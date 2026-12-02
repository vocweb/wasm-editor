import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';

let first, second;
const mount = () => { if (!first) { first = createRoot(document.querySelector('#first')); first.render(<StrictMode><App /></StrictMode>); } };
document.querySelector('#mount').addEventListener('click', mount);
document.querySelector('#unmount').addEventListener('click', () => { first?.unmount(); first = undefined; second?.unmount(); second = undefined; });
document.querySelector('#second').addEventListener('click', () => { if (!second) { second = createRoot(document.querySelector('#another')); second.render(<App />); } });
mount();
