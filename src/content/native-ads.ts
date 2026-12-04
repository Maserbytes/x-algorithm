const marker = '[data-testid="promotedIndicator"], [data-testid="promotedTweet"]';
const cellPlacement = '[data-testid="cellInnerDiv"] > div > div[class] > div[class][data-testid="placementTracking"]';
const disclosure = /^(?:ad|promoted|sponsored|advertisement|gesponsert|anzeige|patrocinado|promocionado|sponsorisé|publicité|anúncio|werbung|広告|プロモーション|광고|广告|廣告|विज्ञापन)$/iu;
const paidBy = /^(?:promoted by|sponsored by|paid for by)\s+\S/i;

export function isNativeAd(card: HTMLElement): boolean {
  if (card.matches(marker) || card.querySelector(marker) || card.closest(cellPlacement)) return true;

  const pixel = '[data-testid$="-impression-pixel"]';
  if (card.querySelector('[data-testid="placementTracking"] ' + pixel) ||
      card.closest('[data-testid="placementTracking"]')?.querySelector(pixel)) return true;

  const label = card.getAttribute('aria-label')?.trim() || '';
  if (disclosure.test(label) || paidBy.test(label)) return true;

  const nodes = card.querySelectorAll<HTMLElement>('span, [aria-label]');
  for (let i = 0; i < nodes.length; i++) {
    const element = nodes[i]!;
    const accessibleLabel = element.getAttribute('aria-label')?.trim() || '';
    const text = element.childElementCount === 0 ? element.textContent?.trim() || '' : '';
    const hasMatch =
      (accessibleLabel.length > 0 && accessibleLabel.length <= 80 && (disclosure.test(accessibleLabel) || paidBy.test(accessibleLabel))) ||
      (text.length > 0 && text.length <= 80 && (disclosure.test(text) || paidBy.test(text)));
    if (!hasMatch) continue;
    if (!element.closest('[data-testid="tweetText"], [data-testid="User-Name"], a, [role="link"], [data-testid="card.wrapper"]')) {
      return true;
    }
  }
  return false;
}
