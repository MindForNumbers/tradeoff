import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Overlay from './Overlay.jsx';
import { PARAM } from '../src/messages.js';
import { followExtensionTheme } from '../ui/theme.js';
import './overlay.css';

// The user's light / dark setting (not the store page's colours): ?theme= from the content
// script first (theme-boot.js painted with it), then chrome.storage.local, live.
followExtensionTheme({ initial: new URLSearchParams(location.search).get(PARAM.theme), colorScheme: false });

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Overlay />
  </StrictMode>
);
