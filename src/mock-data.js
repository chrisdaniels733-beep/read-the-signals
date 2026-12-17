// Mock YouTube fixture data (Milestone 2). Modeled data for local dev and
// tests — no real API key exists yet, and nothing here is fetched live.
//
// The Tom Bilyeu cluster is transcribed from the real 2026-12-17 case
// (v2 spec §0.1) and is the permanent Strong regression fixture. Clean
// fixtures model the false-positive shapes in v2 spec §5. Commenter stats
// for the cluster are modeled (young, zero-content channels), labeled as
// such — the real channels were not enriched.

const MIN = 60000, DAY = 86400000;
const iso = t => new Date(t).toISOString();

function buildFixtures(now = new Date()) {
  const t0 = now.getTime();
  // Tom Bilyeu video published 70 minutes ago; cluster struck in a burst.
  const tomPublished = t0 - 70 * MIN;
  const gamingPublished = t0 - 3 * 60 * MIN;
  const cleanPublished = t0 - 5 * 60 * MIN;

  const channels = [
    { channelId: 'UCtomBilyeuMock', handle: '@TomBilyeu', title: 'Tom Bilyeu',
      uploadsPlaylistId: 'UUtomBilyeuMock', subscriberCount: 3200000, videoCount: 1400,
      createdAt: iso(t0 - 9 * 365 * DAY) },
    { channelId: 'UCgamingMock', handle: '@BlockQuestFamily', title: 'BlockQuest Family',
      uploadsPlaylistId: 'UUgamingMock', subscriberCount: 480000, videoCount: 620,
      createdAt: iso(t0 - 6 * 365 * DAY) },
    { channelId: 'UCcryptoMock', handle: '@LedgerAndLogic', title: 'Ledger and Logic',
      uploadsPlaylistId: 'UUcryptoMock', subscriberCount: 210000, videoCount: 340,
      createdAt: iso(t0 - 5 * 365 * DAY) },
  ];

  const videos = [
    { videoId: 'vid-tom-debt', channelId: 'UCtomBilyeuMock',
      title: 'The Fed Is About To Break The Economy',
      description: 'Debt, interest rates, and what higher-for-longer does to households.',
      tags: ['economy', 'debt', 'interest rates', 'federal reserve'],
      publishedAt: iso(tomPublished), commentCount: 56 },
    { videoId: 'vid-gaming-build', channelId: 'UCgamingMock',
      title: 'We Built a Working Roller Coaster in BlockQuest!',
      description: 'Family-friendly build challenge. Comment your favorite part!',
      tags: ['gaming', 'blockquest', 'family'], publishedAt: iso(gamingPublished), commentCount: 212 },
    { videoId: 'vid-crypto-review', channelId: 'UCcryptoMock',
      title: 'Vexorum and Quanturium Presales: What the Documents Actually Say',
      description: 'Reviewing the Vexorum and Quanturium presale documents, tokenomics, and audit claims.',
      tags: ['crypto', 'presale', 'vexorum', 'quanturium'], publishedAt: iso(cleanPublished), commentCount: 98 },
  ];

  const c = (id, videoId, authorChannelId, authorHandle, text, likeCount, atMin) => ({
    id, videoId, authorChannelId, authorHandle, text, likeCount,
    publishedAt: iso((videoId === 'vid-tom-debt' ? tomPublished :
      videoId === 'vid-gaming-build' ? gamingPublished : cleanPublished) + atMin * MIN),
  });

  const comments = [
    // --- Tom Bilyeu cluster (real transcription, v2 spec §0.1) ---
    c('cmt-shrabya', 'vid-tom-debt', 'UCshrabyaMock', '@ShrabyaBarber',
      'Holding Quanturium through thick and thin. This project has diamond hands potential', 0, 10),
    c('cmt-topical', 'vid-tom-debt', 'UCregularMock', '@marcuswatches',
      'everything runs on debt. Higher interest only punishes the people.', 14, 32),
    c('cmt-dzielak', 'vid-tom-debt', 'UCdzielakMock', '@DzielakTarallo',
      'Everyone talks about &quot;utility&quot; — Vexorum is actually building it.', 0, 64),
    c('cmt-wylie', 'vid-tom-debt', 'UCwylieMock', '@WylieRestrepo',
      'Tired of holding bags? Drop them and load Vexorum.', 0, 65),
    c('cmt-vlastimil', 'vid-tom-debt', 'UCvlastimilMock', '@VlastimilKasum',
      'Call me crazy but Vexorum gives early SOL vibes', 0, 67),
    c('cmt-topical2', 'vid-tom-debt', 'UCregular2Mock', '@debtfreejourney',
      'The part about refinancing timelines at 12:40 is the bit nobody talks about. Great breakdown.', 9, 68),

    // --- Gaming video: free-currency lure cluster (modeled, §11) ---
    c('cmt-g1', 'vid-gaming-build', 'UCg1Mock', '@KadenPlays99',
      'FREE ROBUX generator no survey, worked for me!!', 0, 150),
    c('cmt-g2', 'vid-gaming-build', 'UCg2Mock', '@LunaBuilds',
      'free robux generator link in my profile, first 100 only', 0, 153),
    c('cmt-g3', 'vid-gaming-build', 'UCg3Mock', '@ProGamerZane',
      'DM me for free Robux, winner gets 10000 today', 0, 156),
    c('cmt-g4', 'vid-gaming-build', 'UCg4Mock', '@MiaCrafts',
      'The loop at 4:12 made my little brother scream laughing. Best build yet!', 41, 158),
    c('cmt-g5', 'vid-gaming-build', 'UCg5Mock', '@dadbuilds',
      'We copied the coaster design this weekend, thanks for the measurements in the description.', 18, 165),

    // --- Clean crypto discussion: entity is the video topic (suppression) ---
    c('cmt-k1', 'vid-crypto-review', 'UCk1Mock', '@satoshi_skeptic',
      'Vexorum tokenomics allocate 25 percent to presale, that is the part I keep coming back to.', 22, 60),
    c('cmt-k2', 'vid-crypto-review', 'UCk2Mock', '@chainreader',
      'Quanturium claiming triple audits with no named team is exactly the pattern from 2021.', 31, 75),
    c('cmt-k3', 'vid-crypto-review', 'UCk3Mock', '@longtermholder',
      'Holding neither. Vexorum and Quanturium both need to publish verifiable contracts first.', 17, 95),
    c('cmt-k4', 'vid-crypto-review', 'UCk4Mock', '@quietcompounder',
      'Good review. The staged pricing pressure is the tell for me.', 12, 120),
  ];

  // Modeled commenter channel stats (enrichment responses).
  const young = days => iso(t0 - days * DAY);
  const commenterStats = {
    UCshrabyaMock:   { handle: '@ShrabyaBarber', createdAt: young(21), subscriberCount: 0, videoCount: 0 },
    UCdzielakMock:   { handle: '@DzielakTarallo', createdAt: young(18), subscriberCount: 2, videoCount: 0 },
    UCwylieMock:     { handle: '@WylieRestrepo', createdAt: young(24), subscriberCount: 1, videoCount: 0 },
    UCvlastimilMock: { handle: '@VlastimilKasum', createdAt: young(19), subscriberCount: 0, videoCount: 0 },
    UCregularMock:   { handle: '@marcuswatches', createdAt: young(1500), subscriberCount: 84, videoCount: 3 },
    UCregular2Mock:  { handle: '@debtfreejourney', createdAt: young(900), subscriberCount: 12, videoCount: 0 },
    UCg1Mock: { handle: '@KadenPlays99', createdAt: young(9), subscriberCount: 0, videoCount: 0 },
    UCg2Mock: { handle: '@LunaBuilds', createdAt: young(12), subscriberCount: 3, videoCount: 0 },
    UCg3Mock: { handle: '@ProGamerZane', createdAt: young(7), subscriberCount: 1, videoCount: 0 },
    UCg4Mock: { handle: '@MiaCrafts', createdAt: young(700), subscriberCount: 45, videoCount: 8 },
    UCg5Mock: { handle: '@dadbuilds', createdAt: young(1100), subscriberCount: 6, videoCount: 0 },
    UCk1Mock: { handle: '@satoshi_skeptic', createdAt: young(1600), subscriberCount: 230, videoCount: 12 },
    UCk2Mock: { handle: '@chainreader', createdAt: young(1300), subscriberCount: 98, videoCount: 4 },
    UCk3Mock: { handle: '@longtermholder', createdAt: young(2000), subscriberCount: 41, videoCount: 0 },
    UCk4Mock: { handle: '@quietcompounder', createdAt: young(800), subscriberCount: 17, videoCount: 1 },
  };

  return { channels, videos, comments, commenterStats };
}

module.exports = { buildFixtures };
