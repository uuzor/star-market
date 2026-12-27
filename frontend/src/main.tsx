import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { StellarWalletProvider } from './wallet/StellarWallet.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StellarWalletProvider>
    <App />
  </StellarWalletProvider>,
);
