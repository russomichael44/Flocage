// Saves the Firebase web settings (project id and public API key) to public/firebase-config.json before a build,
// read from the Firebase Hosting site: https://<project>.web.app/__/firebase/init.json.
// The Windows and Android apps need them for the admin sign-in; the website can also read them at run time.
// The API key of a Firebase web app is public by design: access is controlled by firestore.rules.
// Never fails the build.
import fs from 'node:fs';

const project = process.env.VITE_FIREBASE_PROJECT_ID || 'flocagestudio';
const url = `https://${project}.web.app/__/firebase/init.json`;
try {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  const c = r.ok ? await r.json().catch(() => null) : null;
  if (!c?.apiKey || !c?.projectId) throw new Error(`HTTP ${r.status}, no Firebase settings`);
  fs.writeFileSync('public/firebase-config.json', JSON.stringify({ projectId: c.projectId, apiKey: c.apiKey }, null, 2) + '\n');
  console.log(`Firebase settings saved for project ${c.projectId}`);
} catch (e) {
  console.log(`::warning::Firebase settings not found at ${url} (${e.message}). User codes still work; the admin area of the apps needs them: build again once the website is online.`);
}
