import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/400-italic.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/300.css';
import './styles.css';
import { startPage } from './router.js';
import { applyTheme } from './theme.js';

applyTheme();
// Opened without a page (not from a label link or a print page): go to the chosen one.
if (!location.hash) history.replaceState(null, '', `#${startPage()}`);

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
