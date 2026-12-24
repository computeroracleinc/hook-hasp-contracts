/**
 * Air-gapped QR signing modal orchestrator.
 *
 * Manages the full user-facing workflow:
 *   1. Export — renders unsigned auth payload as QR code frame(s) for display.
 *   2. Import — scans signed credential back via webcam, file upload, or paste.
 *   3. Verify — calls the client-side verifier and surfaces errors.
 *
 * This module is intentionally UI-framework-agnostic. It exposes a plain-TS
 * class that callers wire to any DOM or component layer. It references only
 * browser-standard APIs (HTMLElement, MediaDevices, FileReader).
 *
 * Camera scanning requires the browser to grant `getUserMedia` permission.
 * When permission is denied or the API is unavailable, the modal automatically
 * switches to the manual entry fallback (hex/JSON paste or .json file upload).
 */

import {
  AirGappedAuthPayload,
  MultipartAccumulator,
  PayloadDecodeError,
  SignedCredentialPacket,
  SINGLE_FRAME_BYTE_LIMIT,
  airGappedExpirationLedger,
  decodeAuthPayloadFromQr,
  decodeSignedCredentialPacket,
  encodeAuthPayloadToQrFrames,
  isExpired,
  ledgersUntilExpiry,
} from "../../sdk/src/air-gapped-qr.js";
import {
  SignatureVerificationError,
  VerifiedCredential,
  verifySignedCredential,
} from "../../sdk/src/qr-signature-verifier.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Configuration passed when opening the air-gapped signing modal. */
export interface AirGappedModalOptions {
  /** The unsigned auth payload to export as a QR code. */
  payload: AirGappedAuthPayload;
  /** Current ledger sequence number, used for expiration warnings. */
  currentLedger: number;
  /**
   * Called with a verified credential once the user has successfully scanned
   * or pasted a signed response. The caller attaches it to the transaction.
   */
  onCredentialImported: (credential: VerifiedCredential) => void;
  /** Called when the user cancels or the modal is dismissed without a result. */
  onCancelled?: () => void;
  /**
   * Optional: frame interval in milliseconds for animated multi-part QR.
   * Defaults to 400 ms.
   */
  animationIntervalMs?: number;
}

/** Current phase of the modal state machine. */
export type ModalPhase =
  | "export-qr"       // Showing QR code(s) for the user to scan with their device
  | "import-camera"   // Scanning signed credential back via webcam
  | "import-manual"   // Manual paste / file upload fallback
  | "verifying"       // Verification in progress
  | "success"         // Credential accepted
  | "error";          // Verification or scan error

/** Snapshot of modal state, emitted on every change. */
export interface ModalState {
  phase: ModalPhase;
  /** Current QR frame string to render (single or animated). */
  currentQrFrame: string | null;
  /** For animated QR: 0-based index of the frame being displayed. */
  currentFrameIndex: number;
  /** Total number of QR frames (1 for static). */
  totalFrames: number;
  /** Multi-part scan progress: how many frames have been received. */
  receivedFrames: number;
  /** Multi-part scan progress: how many frames are expected total. */
  expectedFrames: number | null;
  /** True if the camera scanner is active. */
  cameraActive: boolean;
  /** True if the camera permission was denied / unavailable. */
  cameraUnavailable: boolean;
  /** Error message to display (null when no error). */
  errorMessage: string | null;
  /** Warning: ledgers remaining until expiry (null when not applicable). */
  expirationWarning: string | null;
  /** Set once verification succeeds. */
  verifiedCredential: VerifiedCredential | null;
}

// ---------------------------------------------------------------------------
// Modal controller
// ---------------------------------------------------------------------------

/**
 * AirGappedSigningModal orchestrates the export→scan→verify cycle.
 *
 * Subscribe to state changes via `onStateChange` and render accordingly.
 *
 * ```ts
 * const modal = new AirGappedSigningModal({
 *   payload,
 *   currentLedger,
 *   onCredentialImported: (cred) => attachToTx(cred),
 *   onCancelled: () => closeDialog(),
 * });
 * modal.onStateChange = (state) => renderModal(state);
 * modal.open();
 * ```
 */
export class AirGappedSigningModal {
  public onStateChange: ((state: ModalState) => void) | null = null;

  private readonly options: Required<
    Pick<AirGappedModalOptions, "payload" | "currentLedger" | "onCredentialImported"> &
      Partial<Pick<AirGappedModalOptions, "onCancelled" | "animationIntervalMs">>
  >;

  private qrFrames: string[] = [];
  private animationIndex = 0;
  private animationTimer: ReturnType<typeof setInterval> | null = null;
  private accumulator = new MultipartAccumulator();
  private videoStream: MediaStream | null = null;
  private animationFrameHandle: number | null = null;

  private state: ModalState = {
    phase: "export-qr",
    currentQrFrame: null,
    currentFrameIndex: 0,
    totalFrames: 1,
    receivedFrames: 0,
    expectedFrames: null,
    cameraActive: false,
    cameraUnavailable: false,
    errorMessage: null,
    expirationWarning: null,
    verifiedCredential: null,
  };

  constructor(options: AirGappedModalOptions) {
    this.options = {
      payload: options.payload,
      currentLedger: options.currentLedger,
      onCredentialImported: options.onCredentialImported,
      onCancelled: options.onCancelled,
      animationIntervalMs: options.animationIntervalMs ?? 400,
    };
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /**
   * Opens the modal, generates QR frames, and starts the export animation.
   * Emits the first state change synchronously.
   */
  open(): void {
    const { payload, currentLedger } = this.options;

    // Extend expiration window for air-gapped use if the caller did not
    // already do so.
    const ledgersRemaining = ledgersUntilExpiry(payload.expirationLedger, currentLedger);
    const expirationWarning =
      ledgersRemaining < 50
        ? `Warning: credential expires in ${ledgersRemaining} ledger(s).`
        : ledgersRemaining < 300
          ? `Heads-up: ${ledgersRemaining} ledgers (~${Math.round(ledgersRemaining * 5 / 60)} min) until expiry.`
          : null;

    this.qrFrames = encodeAuthPayloadToQrFrames(payload);
    this.animationIndex = 0;

    this.emit({
      phase: "export-qr",
      currentQrFrame: this.qrFrames[0],
      currentFrameIndex: 0,
      totalFrames: this.qrFrames.length,
      receivedFrames: 0,
      expectedFrames: null,
      cameraActive: false,
      cameraUnavailable: false,
      errorMessage: null,
      expirationWarning,
      verifiedCredential: null,
    });

    if (this.qrFrames.length > 1) {
      this.startQrAnimation();
    }
  }

  /** Transitions from the export view to the camera scanning phase. */
  async startCameraScan(): Promise<void> {
    this.stopQrAnimation();

    if (
      typeof globalThis.navigator?.mediaDevices?.getUserMedia !== "function"
    ) {
      this.handleCameraUnavailable();
      return;
    }

    try {
      this.videoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      this.accumulator = new MultipartAccumulator();
      this.updateState({ phase: "import-camera", cameraActive: true });
    } catch (err) {
      const isPermissionDenied =
        err instanceof DOMException &&
        (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
      if (isPermissionDenied) {
        this.handleCameraUnavailable();
      } else {
        this.updateState({
          phase: "import-camera",
          cameraActive: false,
          errorMessage: `Camera error: ${String(err)}`,
        });
      }
    }
  }

  /**
   * Attaches the camera video stream to a `<video>` element so the caller
   * can render the preview and implement QR frame detection (e.g., using
   * `jsQR` or similar). Call after `startCameraScan()` resolves.
   */
  attachVideoStream(videoElement: HTMLVideoElement): void {
    if (!this.videoStream) return;
    videoElement.srcObject = this.videoStream;
  }

  /**
   * Feed a raw QR frame string detected by the caller's QR decoder.
   *
   * For single-frame payloads call once; for animated payloads call once per
   * scanned frame until `isComplete()` indicates all parts arrived.
   *
   * Returns `true` when all frames have been collected and import can proceed.
   */
  feedScannedFrame(rawFrame: string): boolean {
    try {
      const parsed = this.tryParseFrame(rawFrame);
      if (parsed === null) return false;

      if ("kind" in parsed && parsed.kind === "signed") {
        // Directly received a SignedCredentialPacket QR (single-frame).
        void this.importAndVerify(JSON.stringify(parsed.packet));
        return true;
      }

      return false;
    } catch (err) {
      this.updateState({
        errorMessage: `Scan error: ${String(err)}`,
      });
      return false;
    }
  }

  /**
   * Feed raw JSON (pasted or read from a file) as the signed credential.
   * Transitions to `verifying` and then `success` or `error`.
   */
  async importFromText(rawJson: string): Promise<void> {
    await this.importAndVerify(rawJson);
  }

  /**
   * Feed a `.json` file containing the signed credential.
   * Transitions to `verifying` and then `success` or `error`.
   */
  async importFromFile(file: File): Promise<void> {
    const text = await readFileAsText(file);
    await this.importAndVerify(text);
  }

  /** Switch to the manual entry fallback explicitly (skipping camera). */
  switchToManual(): void {
    this.stopCamera();
    this.updateState({ phase: "import-manual", cameraActive: false });
  }

  /** Cancel the modal and release all resources. */
  cancel(): void {
    this.destroy();
    this.options.onCancelled?.();
  }

  /** Release camera stream and timers. Call when the modal is unmounted. */
  destroy(): void {
    this.stopQrAnimation();
    this.stopCamera();
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private handleCameraUnavailable(): void {
    this.updateState({
      phase: "import-manual",
      cameraActive: false,
      cameraUnavailable: true,
      errorMessage:
        "Camera permission denied or unavailable. Please paste the signed credential JSON or upload a .json file.",
    });
  }

  private async importAndVerify(rawJson: string): Promise<void> {
    this.updateState({ phase: "verifying", errorMessage: null });

    let packet: SignedCredentialPacket;
    try {
      packet = decodeSignedCredentialPacket(rawJson);
    } catch (err) {
      this.updateState({
        phase: "error",
        errorMessage:
          err instanceof PayloadDecodeError
            ? err.message
            : `Failed to parse credential: ${String(err)}`,
      });
      return;
    }

    // Check expiration immediately with the user-visible ledger.
    if (isExpired(packet.expirationLedger, this.options.currentLedger)) {
      this.updateState({
        phase: "error",
        errorMessage: `Credential has expired (expirationLedger=${packet.expirationLedger}, currentLedger=${this.options.currentLedger}). Request a new signed payload.`,
      });
      return;
    }

    let verified: VerifiedCredential;
    try {
      verified = await verifySignedCredential(
        packet,
        this.options.payload.authHashHex,
        this.options.currentLedger
      );
    } catch (err) {
      this.updateState({
        phase: "error",
        errorMessage:
          err instanceof SignatureVerificationError
            ? err.message
            : `Verification error: ${String(err)}`,
      });
      return;
    }

    this.stopCamera();
    this.updateState({ phase: "success", verifiedCredential: verified });
    this.options.onCredentialImported(verified);
  }

  private tryParseFrame(
    raw: string
  ): { kind: "signed"; packet: SignedCredentialPacket } | null {
    // Try as a signed credential packet directly.
    try {
      const packet = decodeSignedCredentialPacket(raw);
      return { kind: "signed", packet };
    } catch {
      // Not a signed credential — could be a multi-part auth payload frame.
    }

    // Try as a multi-part payload frame accumulation.
    try {
      this.accumulator.add(raw);
      this.updateState({
        receivedFrames: this.accumulator.receivedCount(),
        expectedFrames: this.accumulator.expectedTotal(),
      });
      if (this.accumulator.isComplete()) {
        const json = this.accumulator.reassemble();
        // Decoded a full auth payload — not a signed credential. This path is
        // for a device that wraps the signed credential in animated QR.
        const packet = decodeSignedCredentialPacket(json);
        return { kind: "signed", packet };
      }
    } catch {
      // Frame was not a multi-part Latch payload either.
    }

    // Try as a single-frame auth payload (round-trip test helper).
    try {
      decodeAuthPayloadFromQr(raw);
    } catch {
      // Silently ignore unrecognised frames.
    }

    return null;
  }

  private startQrAnimation(): void {
    const interval = this.options.animationIntervalMs ?? 400;
    this.animationTimer = setInterval(() => {
      this.animationIndex =
        (this.animationIndex + 1) % this.qrFrames.length;
      this.updateState({
        currentQrFrame: this.qrFrames[this.animationIndex],
        currentFrameIndex: this.animationIndex,
      });
    }, interval);
  }

  private stopQrAnimation(): void {
    if (this.animationTimer !== null) {
      clearInterval(this.animationTimer);
      this.animationTimer = null;
    }
    if (this.animationFrameHandle !== null) {
      cancelAnimationFrame(this.animationFrameHandle);
      this.animationFrameHandle = null;
    }
  }

  private stopCamera(): void {
    if (this.videoStream) {
      for (const track of this.videoStream.getTracks()) {
        track.stop();
      }
      this.videoStream = null;
    }
  }

  private updateState(partial: Partial<ModalState>): void {
    this.state = { ...this.state, ...partial };
    this.emit(this.state);
  }

  private emit(state: ModalState): void {
    this.state = state;
    this.onStateChange?.(state);
  }
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/**
 * Reads a `File` object as a UTF-8 text string.
 */
function readFileAsText(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () =>
      reject(new Error(`Failed to read file: ${file.name}`));
    reader.readAsText(file, "utf-8");
  });
}

// ---------------------------------------------------------------------------
// Factory helper
// ---------------------------------------------------------------------------

/**
 * Convenience factory: builds an `AirGappedAuthPayload` with the recommended
 * extended expiration window for air-gapped signing and returns both the
 * payload and the computed expiration ledger.
 *
 * @param base            Payload fields (without `expirationLedger`).
 * @param currentLedger   Current ledger sequence from the network.
 * @param extraLedgers    Additional ledgers beyond the air-gapped extension default (300).
 */
export function buildAirGappedPayload(
  base: Omit<AirGappedAuthPayload, "expirationLedger">,
  currentLedger: number,
  extraLedgers = 0
): { payload: AirGappedAuthPayload; expirationLedger: number } {
  const expirationLedger = airGappedExpirationLedger(currentLedger, 300 + extraLedgers);
  const payload: AirGappedAuthPayload = { ...base, expirationLedger };
  return { payload, expirationLedger };
}

export {
  AirGappedAuthPayload,
  SignedCredentialPacket,
  VerifiedCredential,
  SINGLE_FRAME_BYTE_LIMIT,
};
