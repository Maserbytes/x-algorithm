import assert from 'node:assert/strict';
import { launchExtensionHarness, type FixtureTweetSpec } from './x-harness.ts';

const onlyNativeAndPromotions = {
  ragebait: { enabled: false },
  country: { excludedCodes: [], blockedRegions: [], lookupPlatformMetadata: false },
  filters: { hideGiveaways: false, hideSuspectedAiSpam: false, hideAdsPromotions: true },
};

export async function runContentScenarios(
  distDir: string, runTest: (name: string, test: () => Promise<void>) => Promise<void>,
): Promise<void> {
  await runTest('13. Native module ads and organic promotions with other content filters off', async () => {
    const tweets: FixtureTweetSpec[] = [
      { id: '99401', authorId: '99411', handle: 'fixture_paid', text: 'A paid X placement', isPromoted: true, moduleGroupId: 'mixed' },
      { id: '99402', authorId: '99412', handle: 'fixture_organic', text: 'I shipped my open source browser extension today.', moduleGroupId: 'mixed' },
      { id: '99403', authorId: '99413', handle: 'fixture_sponsor', text: 'Paid partnership with Example Studios' },
      { id: '99404', authorId: '99414', handle: 'fixture_news', text: 'We discussed why #ad labels matter for consumers.' },
      { id: '99405', authorId: '99415', handle: 'fixture_affil', text: 'Affiliate links: here are the supplies I used.' },
      { id: '99406', authorId: '99416', handle: 'fixture_offer', text: 'Limited time offer, buy now. Guaranteed returns. DM me now.' },
    ];
    const page = { cursor: null, nextCursor: null, terminated: true, tweets };
    const h = await launchExtensionHarness(distDir, {
      batchesByOp: { HomeTimeline: [page], HomeLatestTimeline: [page] },
      aboutResponses: {}, htmlOptions: { transport: 'xhr', recycleDom: true },
    });
    try {
      await h.setPreferences(onlyNativeAndPromotions);
      await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
      await h.page.locator('[data-fixture-id="99402"]').waitFor({ state: 'attached' });
      const ids = await h.page.evaluate(() => (window as any).__xMockStats.renderedIds as string[]);
      assert.equal(ids.includes('99401'), false, 'Paid module ad must never reach the renderer');
      await h.page.waitForFunction(() => document.querySelector('[data-fixture-id="99403"]')?.hasAttribute('data-xa-hidden'),
        null, { timeout: 4500 }).catch(() => assert.fail('Ad-only settings left the disclosed organic sponsor visible'));
      for (const id of ['99405', '99406']) {
        await h.page.locator('[data-fixture-id="' + id + '"][data-xa-hidden]').waitFor({ state: 'attached', timeout: 6000 });
      }
      const state = async (id: string) => h.page.locator('[data-fixture-id="' + id + '"]').getAttribute('data-xa-hidden');
      assert.equal(await state('99402'), null);
      assert.equal(await state('99404'), null);
      assert.equal(await state('99405'), '1');
      assert.equal(await state('99406'), '1');
      await h.setPreferences({ ...onlyNativeAndPromotions, filters: {
        ...onlyNativeAndPromotions.filters, hideAdsPromotions: false,
        organicPromotions: { sponsorship: false, affiliate: true, spam: false },
      } });
      await h.page.waitForFunction(() => document.querySelector('[data-fixture-id="99405"]')?.hasAttribute('data-xa-hidden') &&
        !document.querySelector('[data-fixture-id="99403"]')?.hasAttribute('data-xa-hidden'));
      assert.equal(await state('99406'), null);
    } finally {
      await h.cleanup();
    }
  });

  await runTest('14. Ragebait restrictions, AI disclosures and reversible corrections alongside country filtering', async () => {
    const tweets: FixtureTweetSpec[] = [
      { id: '99501', authorId: '99511', handle: 'fixture_dom_ai', text: 'The night sky', hasMedia: 'photo', aiDisclosure: 'dom' },
      { id: '99502', authorId: '99512', handle: 'fixture_gql_ai', text: 'Red hills', hasMedia: 'photo', aiDisclosure: 'metadata' },
      { id: '99503', authorId: '99513', handle: 'fixture_ai_news', text: 'I wrote about how to spot AI-generated images.' },
      { id: '99504', authorId: '99514', handle: 'fixture_bait', text: 'Anyone who disagrees with me is brainwashed. Stay mad.' },
      { id: '99505', authorId: '99515', handle: 'fixture_satire', text: 'Apple invented charging again. Truly revolutionary.' },
      { id: '99506', authorId: '99516', handle: 'fixture_quote', text: 'Targeting people for disagreeing is wrong.',
        quoted: { id: '99604', authorId: '99614', handle: 'fixture_other', text: 'Anyone who disagrees is brainwashed. Stay mad.' } },
      { id: '99507', authorId: '99517', handle: 'fixture_country', text: 'Ordinary post from an excluded country' },
      { id: '99508', authorId: '99518', handle: 'fixture_ad', text: 'A paid X placement', isPromoted: true },
      { id: '99509', authorId: '99519', handle: 'fixture_affil', text: 'Affiliate links: here are the supplies I used.' },
    ];
    const h = await launchExtensionHarness(distDir, {
      batchesByOp: { HomeTimeline: [{ cursor: null, nextCursor: null, terminated: true, tweets }] },
      aboutResponses: {}, htmlOptions: { transport: 'fetch', recycleDom: true },
    });
    try {
      const { prefs } = await h.sendExtMessage('xalg:get_prefs');
      const ragebait = { ...prefs.ragebait, enabled: true, categories: {
        ...prefs.ragebait.categories, potential_ragebait: { sensitivity: 55, action: 'collapse' },
      } };
      const settings = {
        ...onlyNativeAndPromotions, ragebait,
        country: { ...onlyNativeAndPromotions.country, excludedCodes: ['IN'] },
        filters: { ...onlyNativeAndPromotions.filters, hideAiGeneratedContent: true, aiGeneratedEvidence: 'disclosed_only',
          organicPromotions: { sponsorship: true, affiliate: true, spam: true } },
      };
      await h.setPreferences(settings);
      await h.seedGeoCache([{ accountId: '99517', handle: 'fixture_country', accountBasedIn: 'India' }]);
      await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
      const hidden = (id: string) => h.page.locator('[data-fixture-id="' + id + '"][data-xa-hidden]');
      for (const id of ['99501', '99504']) await hidden(id).waitFor({ state: 'attached', timeout: 12000 });
      const gqlAi = h.page.locator('[data-fixture-id="99502"]');
      const showPost = h.page.getByRole('button', { name: /Show post.*Potential Ragebait/ });
      assert.equal(await showPost.count(), 1);
      for (const id of ['99503', '99505', '99506']) {
        await h.page.locator('[data-fixture-id="' + id + '"]').waitFor({ state: 'attached' });
        assert.equal(await hidden(id).count(), 0);
      }
      const assertIndependent = async () => {
        assert.equal(await hidden('99501').count(), 1);
        assert.equal(await gqlAi.isVisible(), false, 'Metadata-disclosed AI remains excluded');
        assert.equal(await affiliate.isVisible(), false, 'Affiliate remains excluded in every ragebait mode');
        for (const id of ['99507', '99508']) assert.equal(await h.page.locator('[data-fixture-id="' + id + '"]').count(), 0);
      };
      const affiliate = h.page.locator('[data-fixture-id="99509"]');
      await h.page.waitForFunction(() => {
        const affiliate = document.querySelector('[data-fixture-id="99509"]');
        return !affiliate || affiliate.hasAttribute('data-xa-hidden');
      });
      // Track every write, not only the final snapshot: a ragebait change
      // must not briefly reveal an independently AI-blocked card.
      const aiHiddenChanges: string[] = [];
      await h.page.exposeFunction('qaRecordAiHideChanges', (oldValues: string[]) => aiHiddenChanges.push(...oldValues));
      await h.page.locator('[data-fixture-id="99501"]').evaluate(article => {
        new MutationObserver(records => {
          const previousHides = records.map(record => record.oldValue).filter((value): value is string => value !== null);
          if (previousHides.length) void (window as any).qaRecordAiHideChanges(previousHides);
        }).observe(article, { attributes: true, attributeFilter: ['data-xa-hidden'], attributeOldValue: true });
      });
      await assertIndependent();
      const reorder = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).reverse()) as T;
      await h.setPreferences({ ...settings, filters: reorder(settings.filters),
        country: reorder(settings.country), ragebait: { ...ragebait, restrictionMode: 'full' } });
      await showPost.waitFor({ state: 'detached' });
      assert.equal(await hidden('99504').count(), 1);
      await assertIndependent();
      await h.setPreferences({ ...settings, ragebait: { ...ragebait, enabled: false, restrictionMode: 'full' } });
      await hidden('99504').waitFor({ state: 'detached' });
      await assertIndependent();
      await h.setPreferences({ ...settings, ragebait: { ...ragebait, restrictionMode: 'mild' } });
      await showPost.waitFor();
      await showPost.click();
      await hidden('99504').waitFor({ state: 'detached' });
      await assertIndependent();
      assert.deepEqual(aiHiddenChanges, [], 'Ragebait changes never remove an independent AI hide');
      await h.setPreferences(settings);
      assert.equal((await h.sendExtMessage('xalg:set_content_feedback', { id: '99504', detector: 'ragebait', action: 'allow' })).ok, true);
      assert.equal((await h.sendExtMessage('xalg:set_content_feedback', { id: '99501', detector: 'ai', action: 'allow' })).ok, true);
      for (const id of ['99501', '99504']) await hidden(id).waitFor({ state: 'detached' });
      await h.stopServiceWorkers();
      await h.page.reload({ waitUntil: 'domcontentloaded' });
      await h.page.locator('[data-fixture-id="99503"]').waitFor({ state: 'attached' });
      await gqlAi.waitFor({ state: 'hidden' });
      for (const id of ['99501', '99504']) assert.equal(await hidden(id).count(), 0);
      assert.equal((await h.sendExtMessage('xalg:set_content_feedback', { id: '99504', detector: 'ragebait', action: 'undo' })).ok, true);
      await hidden('99504').waitFor({ state: 'attached' });
      ragebait.categories.potential_ragebait.action = 'hide';
      await h.setPreferences({ ...settings, ragebait });
      await showPost.waitFor({ state: 'detached' });
      await hidden('99504').waitFor({ state: 'attached' });
    } finally {
      await h.cleanup();
    }
  });
}
