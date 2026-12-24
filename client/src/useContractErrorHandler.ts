/**
 * Framework-agnostic contract error handler with deduplication.
 *
 * `useContractErrorHandler` is designed to be wrapped by a React hook or any
 * other UI framework's reactive primitive. It is written as a plain TypeScript
 * class/factory so it can be unit-tested without a DOM or React runtime.
 *
 * Usage in React:
 *
 *   const handler = useRef(createContractErrorHandler());
 *   const [errors, setErrors] = useState<ToastError[]>([]);
 *   handler.current.subscribe(setErrors);
 *   // then: handler.current.handleError(rawErrorString);
 */

import { parseSorobanError, type ParsedContractError } from "./error-parser.js";

export interface ToastError {
  /** Unique ID for this toast instance, used for dismissal. */
  id: string;
  /** Structured error from the parser. */
  parsed: ParsedContractError;
  /** Unix milliseconds when this error was first captured. */
  timestamp: number;
}

type Subscriber = (errors: ToastError[]) => void;

/**
 * How long (ms) the same error code is considered a duplicate after it first
 * appears. Errors within this window are dropped instead of stacking.
 */
const DEDUP_WINDOW_MS = 5_000;

// ---------------------------------------------------------------------------
// Core handler (framework-agnostic)
// ---------------------------------------------------------------------------

export interface ContractErrorHandler {
  /** Parse and record a raw error string or Error object. No-op for non-contract errors. */
  handleError(raw: string | Error): void;
  /** Remove a toast by its ID. */
  dismissError(id: string): void;
  /** Current snapshot of active errors. */
  readonly activeErrors: ToastError[];
  /** Subscribe to state changes. Returns an unsubscribe function. */
  subscribe(fn: Subscriber): () => void;
}

/**
 * Creates a stateful contract error handler instance.
 *
 * Call `subscribe` to receive updates whenever the error list changes.
 * Call `handleError` with a raw Soroban RPC error string to parse and
 * record it. Duplicate error codes within `DEDUP_WINDOW_MS` are silently
 * dropped to prevent toast storms during polling.
 */
export function createContractErrorHandler(): ContractErrorHandler {
  let errors: ToastError[] = [];
  const subscribers = new Set<Subscriber>();
  /** Tracks the last timestamp an error code was shown, for deduplication. */
  const lastSeenAt = new Map<number, number>();

  function notify(): void {
    const snapshot = [...errors];
    for (const fn of subscribers) fn(snapshot);
  }

  function handleError(raw: string | Error): void {
    const rawStr = raw instanceof Error ? raw.message : raw;
    const parsed = parseSorobanError(rawStr);
    if (!parsed) return; // not a contract error — ignore

    const now = Date.now();
    const last = lastSeenAt.get(parsed.code);
    if (last !== undefined && now - last < DEDUP_WINDOW_MS) return; // duplicate

    lastSeenAt.set(parsed.code, now);

    const toast: ToastError = {
      id: `${parsed.code}-${now}-${Math.random().toString(36).slice(2, 7)}`,
      parsed,
      timestamp: now,
    };

    errors = [...errors, toast];
    notify();
  }

  function dismissError(id: string): void {
    const before = errors.length;
    errors = errors.filter((e) => e.id !== id);
    if (errors.length !== before) notify();
  }

  function subscribe(fn: Subscriber): () => void {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  return {
    handleError,
    dismissError,
    get activeErrors() {
      return [...errors];
    },
    subscribe,
  };
}

// ---------------------------------------------------------------------------
// React-compatible hook shim
//
// This module deliberately avoids importing React so the core logic stays
// testable in Node. A real React app wraps createContractErrorHandler with
// useState/useEffect in its own hook file:
//
//   import { createContractErrorHandler } from "./useContractErrorHandler";
//   import { useEffect, useRef, useState } from "react";
//
//   export function useContractErrorHandler() {
//     const handler = useRef(createContractErrorHandler());
//     const [activeErrors, setActiveErrors] = useState(() =>
//       handler.current.activeErrors
//     );
//     useEffect(() => handler.current.subscribe(setActiveErrors), []);
//     return {
//       handleError: (raw: string | Error) => handler.current.handleError(raw),
//       dismissError: (id: string) => handler.current.dismissError(id),
//       activeErrors,
//     };
//   }
// ---------------------------------------------------------------------------
