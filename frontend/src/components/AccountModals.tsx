import { useState } from 'react';
import { X } from 'lucide-react';
import { StarMarketLogo } from './Header';
import { formatCurrency } from '../utils/format';

interface AuthModalProps {
  mode: 'login' | 'signup';
  onClose: () => void;
  onSuccess: () => void;
}

export function AuthModal({ mode, onClose, onSuccess }: AuthModalProps) {
  const [email, setEmail] = useState('alex@demo.example');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSuccess();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative w-full max-w-[400px] rounded-2xl border border-[#E5E7EB] dark:border-[#2F4156] bg-white dark:bg-[#1E2E3F] p-6 shadow-2xl animate-modal-in">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute right-4 top-4 p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F4F5F7] dark:hover:bg-[#2C3F54] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-center text-center mb-5">
          <StarMarketLogo />
          <h2 className="text-xl font-bold text-[#15181C] dark:text-white mt-3">
            {mode === 'login' ? 'Welcome back' : 'Create demo account'}
          </h2>
          <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-1">
            All balances and orders are simulated locally in your browser.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Enter email"
            className="w-full h-11 px-3.5 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] bg-white dark:bg-[#16222E] text-sm text-[#15181C] dark:text-white outline-none focus:border-[#1652F0]"
          />
          <button
            type="submit"
            className="w-full h-11 rounded-lg bg-[#1652F0] hover:bg-[#1040C8] text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            Continue
          </button>
        </form>

        <div className="flex items-center gap-3 my-4 text-[11px] font-medium text-[#9CA3AF]">
          <span className="flex-1 h-px bg-[#E5E7EB] dark:bg-[#2C3E50]" />
          OR
          <span className="flex-1 h-px bg-[#E5E7EB] dark:bg-[#2C3E50]" />
        </div>

        <button
          type="button"
          onClick={() => {
            onSuccess();
            onClose();
          }}
          className="w-full h-10 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] hover:bg-[#F4F5F7] dark:hover:bg-[#2C3F54] text-sm font-semibold text-[#15181C] dark:text-white transition-colors cursor-pointer"
        >
          Continue with demo wallet
        </button>
      </div>
    </div>
  );
}

interface FundsModalProps {
  mode: 'deposit' | 'withdraw';
  cashBalance: number;
  onClose: () => void;
  onConfirm: (amount: number) => void;
}

export function FundsModal({ mode, cashBalance, onClose, onConfirm }: FundsModalProps) {
  const [amountStr, setAmountStr] = useState(mode === 'deposit' ? '500' : '100');
  const [error, setError] = useState('');

  const amount = Math.max(0, Number.parseFloat(amountStr) || 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (amount <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }
    if (mode === 'withdraw' && amount > cashBalance) {
      setError('Amount exceeds available cash balance.');
      return;
    }
    onConfirm(amount);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative w-full max-w-[380px] rounded-2xl border border-[#E5E7EB] dark:border-[#2F4156] bg-white dark:bg-[#1E2E3F] p-6 shadow-2xl animate-modal-in">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute right-4 top-4 p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F4F5F7] dark:hover:bg-[#2C3F54] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <h2 className="text-lg font-bold text-[#15181C] dark:text-white capitalize">
          {mode} demo funds
        </h2>
        <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-1">
          Current cash balance: <strong className="font-mono-tabular">{formatCurrency(cashBalance)}</strong>
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-bold text-[#6B7280]">
              $
            </span>
            <input
              type="number"
              min="1"
              step="1"
              value={amountStr}
              onChange={(e) => {
                setAmountStr(e.target.value);
                setError('');
              }}
              className="w-full h-11 pl-8 pr-3 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] bg-white dark:bg-[#16222E] text-base font-bold tabular-nums text-[#15181C] dark:text-white outline-none focus:border-[#1652F0]"
            />
          </div>

          <div className="grid grid-cols-4 gap-2">
            {[100, 250, 500, 1000].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => {
                  setAmountStr(String(v));
                  setError('');
                }}
                className="h-8 rounded-md bg-[#F4F5F7] dark:bg-[#16222E] hover:bg-[#E5E7EB] dark:hover:bg-[#2C3F54] text-xs font-semibold tabular-nums text-[#374151] dark:text-[#CBD5E1] cursor-pointer"
              >
                ${v}
              </button>
            ))}
          </div>

          {error && <p className="text-xs font-medium text-[#DC3545]">{error}</p>}

          <button
            type="submit"
            className="w-full h-11 rounded-lg bg-[#1652F0] hover:bg-[#1040C8] text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            Confirm {mode}
          </button>
        </form>
      </div>
    </div>
  );
}
