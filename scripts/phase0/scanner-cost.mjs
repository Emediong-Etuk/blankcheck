#!/usr/bin/env node
// Phase 0, item 8: what the scanner would cost per day, from Nosana's live market prices.
//   node scripts/phase0/scanner-cost.mjs [minutesPerRun=10] [runsPerDay=4]
// Assumes billing per second of run time (to be confirmed by our first real job's cost).
import { API, getJson } from './lib.mjs';

const minutes = Number(process.argv[2] ?? 10);
const runs = Number(process.argv[3] ?? 4);
const markets = await getJson(`${API}/markets`);
const priced = markets
  .filter((m) => typeof m.usd_reward_per_hour === 'number' && m.usd_reward_per_hour > 0)
  .map((m) => ({ slug: m.slug, address: m.address, type: m.type, usdPerHour: +(m.usd_reward_per_hour * (1 + (m.network_fee_percentage ?? 0) / 100)).toFixed(4) }))
  .sort((a, b) => a.usdPerHour - b.usdPerHour);

console.log(`Fetched ${markets.length} markets at ${new Date().toISOString()}; ${priced.length} have a price.`);
console.log(`Assumed: ${minutes} min per run, ${runs} runs per day, price includes the network fee.\n`);
for (const m of priced.slice(0, 5)) {
  const day = (m.usdPerHour * minutes * runs) / 60;
  console.log(`${m.slug.padEnd(26)} $${m.usdPerHour.toFixed(4)}/h  ->  $${day.toFixed(4)}/day, $${(day * 30).toFixed(2)}/30 days, $70 lasts ${Math.floor(70 / day)} days`);
}
