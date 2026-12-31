/** Which clicks in a web card need the user's OK before Claude makes them. */

/** Money moves: asked even where the user turned asking off. */
const MONEY_LABEL = /(결제|구매|주문|송금|이체|계좌|pay|purchase|buy now|checkout|place order|transfer|wire)/i;
/** Destructive: asked unless the user turned asking off for the site. */
const DESTRUCTIVE_LABEL = /(삭제|탈퇴|delete|remove account)/i;

function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin;
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

/**
 * The first label to confirm, if any. `noAskOrigin` is the site the user chose
 * "don't ask" on; it has no effect once the page is on another origin.
 */
export function riskyLabel(labels: string[], pageUrl: string, noAskOrigin: string | undefined): string | undefined {
  const trusted = !!noAskOrigin && originOf(pageUrl) === noAskOrigin;
  return labels.find((l) => MONEY_LABEL.test(l) || (!trusted && DESTRUCTIVE_LABEL.test(l)));
}
