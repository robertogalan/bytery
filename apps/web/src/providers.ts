/** Deploy providers as the UI presents them. The server owns what each one does. */
import type { DeployProvider } from './core.ts';

export const PROVIDERS: { id: DeployProvider; name: string; tag: string; note: string }[] = [
  { id: 'vercel', name: 'Vercel', tag: 'Hands-free', note: 'Free Hobby account works. Preview URL per task, production on merge.' },
  { id: 'ssh', name: 'Linux server', tag: 'SSH', note: 'Any VPS. Host, key, deploy command and a health URL.' },
  { id: 'aws', name: 'AWS', tag: 'Access key', note: 'Amplify, S3 + CloudFront, or EC2.' },
  { id: 'actions', name: 'GitHub Actions', tag: 'Workflow', note: 'Bytery waits for your workflow and reads the result.' },
  { id: 'netlify', name: 'Netlify', tag: 'Token', note: 'Static sites and functions.' },
  { id: 'cloudflare', name: 'Cloudflare Pages', tag: 'Token', note: 'Static sites and Workers.' },
  { id: 'fly', name: 'Fly.io', tag: 'Token', note: 'Containers close to users.' },
  { id: 'render', name: 'Render', tag: 'Token', note: 'Web services and databases.' },
  { id: 'railway', name: 'Railway', tag: 'Token', note: 'Apps with a database in one place.' },
  { id: 'none', name: 'None', tag: 'PR only', note: 'Stop at the pull request.' },
];
export const providerName = (id: DeployProvider) => PROVIDERS.find(p => p.id === id)?.name ?? id;
