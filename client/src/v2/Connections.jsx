import React, { useState } from 'react';
import { FactChip } from './Evidence.jsx';
import { uniqueConnections } from './data.js';

const relations = { adverse_reaction_to: 'reaction to', treats: 'treats', led_to: 'led to', monitors: 'monitors', contraindicated_by: 'conflicts with', follows_up: 'follow-up of' };
const bases = { stated: 'Stated in note', temporal: 'Same day · possible association', inferred: 'Typical use · not stated in chart' };

export default function Connections({ links: allLinks = [], factsById, onSource, ready, loading, error }) {
  const [page, setPage] = useState(0);
  const links = uniqueConnections(allLinks);
  const current = Math.min(page, Math.max(0, Math.ceil(links.length / 25) - 1));
  return <section className="card" aria-labelledby="connections-heading"><div className="card-heading"><h2 id="connections-heading">Connections</h2>{ready && <span className="muted">{links.length} connections</span>}</div>
    {!links.length ? <p className="empty-state">{!ready ? error ? 'Connections unavailable. Review chart sources directly.' : loading ? 'Checking connections between chart facts…' : 'Connections have not been prepared.' : 'No supported connections were returned.'}</p> : <div className="connections-list">{links.slice(current * 25, current * 25 + 25).map((link, index) => <article className="connection" key={`${link.from}-${link.to}-${index}`}>
      <div className="connection-facts"><FactChip fact={factsById.get(link.from)} onSource={onSource} /><span className="relation">— {relations[link.relation] || 'related to'} →</span><FactChip fact={factsById.get(link.to)} onSource={onSource} /></div>
      <p>{link.rationale}</p><span className={`basis ${link.basis}`}>{bases[link.basis] || 'Basis not supplied'}</span>
    </article>)}</div>}
    {links.length > 25 && <div className="pagination"><button type="button" disabled={!current} onClick={() => setPage(current - 1)}>Previous connections</button><span>Page {current + 1} of {Math.ceil(links.length / 25)}</span><button type="button" disabled={(current + 1) * 25 >= links.length} onClick={() => setPage(current + 1)}>Next connections</button></div>}
  </section>;
}
