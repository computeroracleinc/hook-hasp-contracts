// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  integrations: [
    starlight({
      title: 'Hook-Hasp Docs',
      description: 'Developer documentation for the Hook-Hasp Soroban smart-account toolkit.',
      logo: { alt: 'Hook-Hasp', text: 'Hook-Hasp' },
      social: {
        github: 'https://github.com/computeroracleinc/hook-hasp-contracts',
      },
      editLink: {
        baseUrl: 'https://github.com/computeroracleinc/hook-hasp-contracts/edit/main/docs-site/',
      },
      // Pagefind offline full-text search is enabled by default in Starlight.
      // No extra configuration required.
      sidebar: [
        {
          label: 'Get Started',
          items: [
            { label: 'Quickstart', link: '/get-started/quickstart/' },
            { label: 'Architecture', link: '/get-started/architecture/' },
          ],
        },
        {
          label: 'Smart Contracts',
          items: [
            { label: 'Factory', link: '/contracts/factory/' },
            { label: 'Smart Account', link: '/contracts/smart-account/' },
            { label: 'Verifiers', link: '/contracts/verifiers/' },
            { label: 'Policies', link: '/contracts/policies/' },
            { label: 'Fee Forwarder', link: '/contracts/fee-forwarder/' },
            { label: 'Templates', link: '/contracts/templates/' },
          ],
        },
        {
          label: 'Integrations',
          items: [
            { label: 'TypeScript SDK', link: '/integrations/sdk/' },
            { label: 'WebAuthn', link: '/integrations/webauthn/' },
            { label: 'Gasless Relayer', link: '/integrations/relayer/' },
            { label: 'Error Codes', link: '/integrations/error-codes/' },
          ],
        },
        {
          label: 'Security & Audits',
          items: [
            { label: 'Threat Model', link: '/security/threat-model/' },
            { label: 'Audit Scope', link: '/security/audit-scope/' },
            { label: 'SLSA Compliance', link: '/security/slsa/' },
          ],
        },
        {
          label: 'Operations',
          items: [
            { label: 'Deployment', link: '/operations/deployment/' },
            { label: 'TTL & Archival', link: '/operations/ttl-archival/' },
            { label: 'Operator Runbook', link: '/operations/runbook/' },
          ],
        },
      ],
      // Enable Mermaid diagram rendering via the @astrojs/starlight expressive
      // code integration (built-in since Starlight 0.14+).
      expressiveCode: {
        themes: ['github-dark', 'github-light'],
      },
      // Custom CSS for any branding overrides.
      customCss: ['./src/styles/custom.css'],
    }),
  ],
  // Docs site lives at /docs-site; built output goes to dist/.
  outDir: './dist',
});
