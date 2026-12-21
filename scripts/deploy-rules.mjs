// Publishes firestore.rules (security rules of the user codes) with the Firebase Admin SDK and the service account
// of GOOGLE_APPLICATION_CREDENTIALS. The Firebase CLI would first check the project's enabled APIs, which the
// default Firebase service account is not allowed to read.
import fs from 'node:fs';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getSecurityRules } from 'firebase-admin/security-rules';

const projectId = process.env.VITE_FIREBASE_PROJECT_ID || 'flocagestudio';
initializeApp({ credential: applicationDefault(), projectId });
const ruleset = await getSecurityRules().releaseFirestoreRulesetFromSource(fs.readFileSync('firestore.rules', 'utf8'));
console.log(`Firestore security rules published on ${projectId} (${ruleset.name})`);
