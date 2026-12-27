/* Looks for faults that stop a map from being played. Gives a list of { level: 'bad' | 'warn', text, at: [[x, y], ...] }. */
export function check(map) {
  const { width: w, height: h, tiles, json } = map, out = [];
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? '' : tiles[y * w + x]);
  const find = (chars) => [...tiles].flatMap((c, i) => (chars.includes(c) ? [[i % w, Math.floor(i / w)]] : []));
  const say = (level, text, places = []) => out.push({ level, text, at: places });
  const cell = (k) => k.split(',').map(Number), solid = (c) => c === '' || '#7913'.includes(c);
  const point = (p) => (p && Number.isInteger(p.x) && Number.isInteger(p.y) ? [p.x, p.y] : null);

  const red = find('RS'), blue = find('BT'), neutral = find('YU'), endRed = find('['), endBlue = find(']');
  if (!red.length && !blue.length && !neutral.length) say('bad', 'There is no flag.');
  else if (!neutral.length && !red.length !== !blue.length) say('bad', 'Only one team has a flag.', [...red, ...blue]);
  else if (neutral.length && !red.length && !blue.length && !endRed.length !== !endBlue.length) say('warn', 'Only one team has an end zone.', [...endRed, ...endBlue]);

  for (const [team, char, own] of [['red', 'r', red], ['blue', 'b', blue]]) {
    const points = Array.isArray(json.spawnPoints?.[team]) ? json.spawnPoints[team].map(point) : [];
    if (points.some((p) => !p || solid(at(...p)) || at(...p) === ' ')) say('bad', `A ${team} spawn point is in a wall or outside the map.`, points.filter(Boolean));
    if (!points.length && !find(char).length && !own.length) say('bad', `The ${team} team has no place to start.`);
  }
  for (const p of find('x')) if (!(json.switches?.[p.join()]?.toggle ?? []).some((t) => point(t?.pos) && 'g@'.includes(at(t.pos.x, t.pos.y) || '-'))) say('warn', 'A button does nothing.', [p]);
  for (const [k, s] of Object.entries(json.switches ?? {})) {
    if (at(...cell(k)) !== 'x') say('warn', 'The JSON has a button where the picture has none.', [cell(k)]);
    for (const t of s?.toggle ?? []) if (!point(t?.pos) || !'g@'.includes(at(t.pos.x, t.pos.y) || '-')) say('warn', 'A button is wired to a place with no gate and no bomb.', [cell(k)]);
  }
  const ports = find('puv'), exits = new Map(ports.map((p) => [p.join(), point(json.portals?.[p.join()]?.destination)])), into = new Set([...exits.values()].filter(Boolean).map(String));
  for (const p of ports) {
    const e = exits.get(p.join());
    if (!e) { if (!into.has(p.join())) say('bad', 'A portal leads nowhere.', [p]); }
    else if (solid(at(...e))) say('bad', 'A portal leads into a wall.', [p, e]);
  }

  /* every tile a ball reaches from the flags and the starts; slanted walls count as closed, gates as open */
  const seen = new Set(), queue = [...red, ...blue, ...neutral, ...find('rb')], leaks = [];
  for (const team of ['red', 'blue']) queue.push(...(json.spawnPoints?.[team] ?? []).map(point).filter((p) => p && !solid(at(...p))));
  while (queue.length) {
    const [x, y] = queue.pop(), k = `${x},${y}`, c = at(x, y);
    if (seen.has(k) || solid(c)) continue;
    seen.add(k);
    if (c === ' ') { leaks.push([x, y]); continue; }
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) leaks.push([x, y]);
    if (exits.get(k)) queue.push(exits.get(k));
    queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  if (leaks.length) say('bad', 'A ball can leave the map here.', leaks);
  if (red.length && blue.length && seen.size) {
    const go = [red[0]], got = new Set();
    while (go.length) { const [x, y] = go.pop(), k = `${x},${y}`; if (got.has(k) || solid(at(x, y)) || at(x, y) === ' ') continue; got.add(k); if (exits.get(k)) go.push(exits.get(k)); go.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]); }
    if (!blue.some((p) => got.has(p.join()))) say('bad', 'There is no way from the red flag to the blue flag.', [red[0], blue[0]]);
  }
  return out;
}
