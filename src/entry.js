// Entry point: asks for the user code (src/access.js), then loads Flocage Studio. The 3D app is only downloaded
// once the code is accepted.
import './style.css';
import { ensureAccess, openAccount } from './access.js';

document.documentElement.classList.toggle('light', localStorage.getItem('fs.theme') === 'light');
document.getElementById('btnAccess')?.addEventListener('click', openAccount);
ensureAccess().then(() => import('./main.js'));
