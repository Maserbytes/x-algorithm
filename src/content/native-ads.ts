const marker = '[data-testid="promotedIndicator"], [data-testid="promotedTweet"]';
const paidPlacement = '[data-testid="placementTracking"]:has([data-testid$="-impression-pixel"])';
const cellPlacement = '[data-testid="cellInnerDiv"] > div > div[class] > div[class][data-testid="placementTracking"]';
const disclosure = /^(?:ad|promoted|sponsored|advertisement|gesponsert|anzeige|patrocinado|promocionado|sponsorisé|publicité|anúncio|werbung|広告|プロモーション|광고|广告|廣告|विज्ञापन)$/iu;
const paidBy = /^(?:promoted by|sponsored by|paid for by)\s+\S/i;

export function isNativeAd(card: HTMLElement): boolean {
  if (card.matches(marker) || card.querySelector(marker) ||
      card.closest(paidPlacement) || card.querySelector(paidPlacement) || card.closest(cellPlacement)) return true;

  const label = card.getAttribute('aria-label')?.trim() || '';
  if (disclosure.test(label) || paidBy.test(label)) return true;

  for (const element of card.querySelectorAll<HTMLElement>('span, [aria-label]')) {
    if (element.closest('[data-testid="tweetText"], [data-testid="User-Name"], a, [role="link"], [data-testid="card.wrapper"]')) continue;
    const accessibleLabel = element.getAttribute('aria-label')?.trim() || '';
    const text = element.childElementCount === 0 ? element.textContent?.trim() || '' : '';
    if (disclosure.test(accessibleLabel) || disclosure.test(text) || paidBy.test(accessibleLabel) || paidBy.test(text)) return true;
  }
  return false;
}
