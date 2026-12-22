import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/400-italic.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import './styles.css';
import { startPage } from './router.js';
import { applyTheme } from './theme.js';

applyTheme();
// Opened without a page (not from a label link or a print page): go to the chosen one.
if (!location.hash) history.replaceState(null, '', `#${startPage()}`);

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
