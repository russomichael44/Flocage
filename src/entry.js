// Entry point. On the website, asks for the user code (src/access.js), then loads Flocage Studio: the 3D app is only
// downloaded once the code is accepted. The Windows and Android apps open without a code; their key button opens the
// admin area. The dev server (npm run dev, preview tools) opens without a code too.
import './style.css';
import { ensureAccess, openAccount, openAdmin } from './access.js';
import { isElectron, isAndroid } from './platform.js';

const app = isElectron() || isAndroid();
document.documentElement.classList.toggle('light', localStorage.getItem('fs.theme') === 'light');
const btn = document.getElementById('btnAccess');
if (app) {
  btn.dataset.tip = 'admin';
  btn.addEventListener('click', () => openAdmin());
} else {
  btn.addEventListener('click', openAccount);
}
(app || import.meta.env.DEV ? Promise.resolve() : ensureAccess()).then(() => import('./main.js'));
