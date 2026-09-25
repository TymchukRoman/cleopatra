import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './design/index.css';
import './app.css';
import './shell.css';
import './workflows.css';
import { App } from './App.js';

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>,
);
