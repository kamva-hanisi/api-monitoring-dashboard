import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { AccountActionPage, PublicStatusPage } from './AccountPages';
import './style.css';

const path = location.pathname.replace(/\/+$/, '');
const action = path.slice(1);
const status = /^\/status\/([a-z0-9-]+)$/.exec(path);
const page = status ? <PublicStatusPage slug={status[1]}/> : action === 'forgot-password' || action === 'reset-password' || action === 'verify-email'
  ? <AccountActionPage action={action}/> : <App/>;
createRoot(document.getElementById('root')!).render(<React.StrictMode>{page}</React.StrictMode>);
