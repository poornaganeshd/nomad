import { describe, it, expect } from 'vitest';
import { walletShortfall } from '../financeUtils.js';

describe('walletShortfall', () => {
  it('greys nothing out before an amount is typed', () => {
    expect(walletShortfall(0, { balance: 0 })).toBeNull();
    expect(walletShortfall('', { balance: 0 })).toBeNull();
    expect(walletShortfall(NaN, { balance: 0 })).toBeNull();
    expect(walletShortfall(-5, { balance: 0 })).toBeNull();
  });

  it('allows an amount the balance covers exactly', () => {
    expect(walletShortfall(500, { balance: 500 })).toBeNull();
    expect(walletShortfall(0.1 + 0.2, { balance: 0.3 })).toBeNull();
  });

  it('flags a wallet whose balance is below the amount, with what is left', () => {
    expect(walletShortfall(500.01, { balance: 500 })).toEqual({ reason: 'balance', left: 500 });
    expect(walletShortfall(100, { balance: -20 })).toEqual({ reason: 'balance', left: -20 });
  });

  it('flags UPI Lite when its spend limit has less room than the amount', () => {
    expect(walletShortfall(900, { balance: 2000, limitLeft: 800 })).toEqual({ reason: 'limit', left: 800 });
    expect(walletShortfall(900, { balance: 2000, limitLeft: -50 })).toEqual({ reason: 'limit', left: 0 });
    expect(walletShortfall(800, { balance: 2000, limitLeft: 800 })).toBeNull();
  });

  it('reports the balance first when both are short', () => {
    expect(walletShortfall(900, { balance: 100, limitLeft: 50 })).toEqual({ reason: 'balance', left: 100 });
  });

  it('ignores the limit for wallets that have none', () => {
    expect(walletShortfall(50000, { balance: 60000, limitLeft: null })).toBeNull();
  });
});
