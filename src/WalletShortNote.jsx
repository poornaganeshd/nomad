// The one sentence every money-out wallet picker shows when the wallet you
// picked can't pay the amount (see walletGate.js). Same words and look on
// every screen, so it reads as one rule rather than a different refusal in
// each sheet.
export default function WalletShortNote({ name, short, none = false, noneHint, fmt, style }) {
  if (!short) return null;
  const hint = none ? (noneHint || "No wallet covers this amount, so lower it or move money into a wallet first.") : "Pick another wallet or lower the amount.";
  return <div role="alert" data-testid="wallet-short" style={{ marginTop: 9, paddingLeft: 2, fontSize: 11.5, color: "var(--muted)", fontFamily: "var(--font-b)", lineHeight: 1.4, textAlign: "left", ...style }}><span style={{ color: "var(--danger)", fontWeight: 800, fontFamily: "var(--font-h)" }}>{short.reason === "limit" ? `${name || "UPI Lite"} is over its limit.` : `Not enough in ${name || "this wallet"}.`}</span> {short.reason === "limit" ? `It can spend ${fmt(short.left)} more today.` : `It has ${fmt(short.left)}.`} {hint}</div>;
}
