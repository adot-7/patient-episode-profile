import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './v2/App.jsx';
import './v2/styles.css';
import './standalone.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
