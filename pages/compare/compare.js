'use strict';

const RRF_K = 60;
const number = new Intl.NumberFormat('es-UY');
const scoreNumber = new Intl.NumberFormat('es-UY', {minimumFractionDigits: 4, maximumFractionDigits: 4});
const percent = new Intl.NumberFormat('es-UY', {style: 'percent', maximumFractionDigits: 1});
const codeName = title => title.normalize('NFC').trim().replace(/\s+/g, ' ');
const panels = [...document.querySelectorAll('.compare-panel')].map(element => ({
  id: element.dataset.chart,
  list: element.querySelector('.compare-bars'),
  version: element.querySelector('.compare-version'),
  rows: new Map()
}));
const [arxiv, scopus, fusion, families] = panels;
const status = document.getElementById('compare-status');
const tooltip = document.getElementById('compare-tooltip');
const downloadLink = document.getElementById('compare-download');

let pointer, focus, pinned, active;
let tooltipAnchor;
let highlighted = [];
let hoverSource;
const unfilteredScroll = new Map();

function ranked(codes) {
  return [...codes].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id, undefined, {numeric: true}));
}

function fusedRanking(rankings) {
  const scores = new Map();
  for (const ranking of rankings) {
    const seen = new Set();
    ranking.filter(code => code.count > 0).forEach((code, index) => {
      const name = codeName(code.title);
      if (seen.has(name)) return;
      seen.add(name);
      const rank = index + 1;
      const entry = scores.get(name) ?? {title: code.title, value: 0, best: rank};
      entry.value += 1 / (RRF_K + rank);
      entry.best = Math.min(entry.best, rank);
      scores.set(name, entry);
    });
  }
  return [...scores.values()]
    .sort((a, b) => b.value - a.value || a.best - b.best || a.title.localeCompare(b.title))
    .map((row, index) => ({...row, label: String(index + 1)}));
}

function familyRanking(codes, datasets, familyDefinitions) {
  const corpora = [[arxiv.id, 'arXiv'], [scopus.id, 'Scopus']].map(([id, source], index) => ({
    id, source, total: new Set(datasets[index].codes.flatMap(code => code.documents)).size
  }));
  const byFamily = new Map(familyDefinitions.map(([title]) => [title, []]));
  for (const code of codes) byFamily.get(code.family)?.push(code);
  return familyDefinitions.map(([title, description]) => {
    const members = byFamily.get(title);
    const coverage = corpora.map(({id, source, total}) => {
      const count = new Set(members.flatMap(member => member.sources
        .filter(entry => entry.corpus === id).flatMap(entry => entry.documents))).size;
      return {source, count, total};
    });
    const value = coverage.every(entry => entry.total)
      ? coverage.reduce((sum, {count, total}) => sum + count / total, 0) / coverage.length : null;
    return {title, description, members, coverage, value, memberNames: new Set(members.map(code => codeName(code.title)))};
  }).sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.title.localeCompare(b.title, 'es'))
    .map((row, index) => ({...row, label: String(index + 1)}));
}

function reveal(list, button) {
  const view = list.getBoundingClientRect();
  const row = button.getBoundingClientRect();
  if (row.top < view.top) list.scrollTop += row.top - view.top;
  else if (row.bottom > view.bottom) list.scrollTop += row.bottom - view.bottom;
}

function positionTooltip() {
  if (!tooltipAnchor || tooltip.style.getPropertyValue('--compare-popup-top')) return;
  const {button, panel} = tooltipAnchor;
  const row = button.getBoundingClientRect();
  const list = panel.list.getBoundingClientRect();
  if (row.bottom <= Math.max(0, list.top) || row.top >= Math.min(innerHeight, list.bottom)) {
    setPinned(undefined);
    return;
  }
  tooltip.hidden = false;
  const gap = 8;
  const x = Math.max(gap, Math.min(row.left + 32, innerWidth - tooltip.offsetWidth - gap));
  const above = row.top - tooltip.offsetHeight - gap;
  const below = row.bottom + gap;
  const y = below + tooltip.offsetHeight < innerHeight || above < gap ? below : above;
  tooltip.style.left = x + 'px';
  const top = Math.max(gap, Math.min(y, innerHeight - tooltip.offsetHeight - gap));
  tooltip.style.setProperty('--compare-popup-top', top + 'px');
}

function syncTooltip(next) {
  if (next === tooltipAnchor) return;
  tooltip.style.removeProperty('--compare-popup-top');
  tooltipAnchor = next;
  if (!next) {
    tooltip.hidden = true;
    return;
  }
  if (next.panel === families) renderFamily(next);
  else renderOverview(next);
  tooltip.querySelector('h3').focus({preventScroll: true});
}

function popupHeader(title, goBack) {
  const header = document.createElement('header');
  header.className = 'compare-popup-header';
  const heading = document.createElement('h3');
  heading.id = 'compare-popup-heading';
  heading.className = 'compare-tooltip-title';
  heading.tabIndex = -1;
  heading.textContent = title;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'compare-popup-close';
  close.setAttribute('aria-label', 'Cerrar');
  close.textContent = '×';
  close.onclick = closePopup;
  if (goBack) header.append(popupBack(goBack));
  header.append(heading, close);
  return header;
}

function popupBack(action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'compare-popup-back';
  button.textContent = '← Volver';
  button.onclick = action;
  return button;
}

function codeDefinitions(sources) {
  const definitions = new Map();
  for (const {source, description} of sources) {
    if (description && !definitions.has(description)) definitions.set(description, source);
  }
  return definitions;
}

function renderFamily(reference, memberIndex) {
  const {title, description, members, coverage} = reference.row;
  const summary = document.createElement('p');
  summary.textContent = description;
  const metrics = document.createElement('dl');
  metrics.className = 'compare-family-coverage';
  for (const entry of coverage) {
    const term = document.createElement('dt');
    term.textContent = entry.source;
    const value = document.createElement('dd');
    value.textContent = entry.total
      ? number.format(entry.count) + ' de ' + number.format(entry.total) + ' · ' + percent.format(entry.count / entry.total)
      : 'Sin estudios codificados';
    metrics.append(term, value);
  }
  const group = document.createElement('div');
  group.className = 'compare-tooltip-group';
  const list = document.createElement('ul');
  list.className = 'compare-family-members';
  list.setAttribute('aria-label', 'Códigos de la familia');
  members.forEach((member, index) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const ids = [...new Set(member.sources.map(source => source.code))].join(' / ');
    const label = span('compare-family-member-title', '');
    label.append(span('compare-tooltip-label', ids + ' · '), member.title);
    button.append(label);
    const definitions = codeDefinitions(member.sources);
    for (const [description, source] of definitions) {
      const definition = definitions.size > 1 ? source + ' · ' + description : description;
      button.append(span('compare-family-member-description', definition));
    }
    button.onclick = () => {
      renderOverview(reference, member, () => renderFamily(reference, index));
      tooltip.querySelector('h3')?.focus({preventScroll: true});
    };
    item.append(button);
    list.append(item);
  });
  const count = members.length === 1 ? '1 código' : members.length + ' códigos';
  group.append(span('compare-tooltip-label', count), list);
  const method = span('document-metadata', 'Promedio de los dos porcentajes, con estudios únicos por corpus.');
  tooltip.replaceChildren(popupHeader(title), summary, metrics, method, group);
  tooltip.scrollTop = 0;
  positionTooltip();
  list.children[memberIndex]?.firstElementChild.focus();
}

function renderOverview(reference, row = reference.row, goBack) {
  const {title, sources} = row;
  const definitions = codeDefinitions(sources);
  tooltip.replaceChildren(popupHeader(title, goBack));
  for (const [description, source] of definitions) {
    const paragraph = document.createElement('p');
    if (definitions.size > 1) {
      const label = document.createElement('strong');
      label.textContent = source + ' · ';
      paragraph.append(label);
    }
    paragraph.append(description);
    tooltip.append(paragraph);
  }
  for (const details of sources) {
    const {source, documents} = details;
    const group = document.createElement('div');
    group.className = 'compare-tooltip-group';
    const count = documents.length;
    const countLabel = count === 1 ? '1 documento' : count + ' documentos';
    const groupLabel = reference.panel === fusion || goBack ? source + ' · ' + countLabel : countLabel;
    group.append(span('compare-tooltip-label', groupLabel));
    if (count) {
      const list = document.createElement('ul');
      list.setAttribute('aria-label', groupLabel);
      for (const study of documents) {
        const item = document.createElement('li');
        item.textContent = study;
        list.append(item);
      }
      const review = document.createElement('a');
      review.href = document.querySelector('main').dataset.reviewUrl;
      review.textContent = 'Consultar evidencia en el visor';
      group.append(list, review);
    }
    tooltip.append(group);
  }
  tooltip.scrollTop = 0;
  positionTooltip();
}

function setPinned(reference) {
  pinned?.button.setAttribute('aria-expanded', 'false');
  pinned = reference;
  pinned?.button.setAttribute('aria-expanded', 'true');
  syncTooltip(pinned);
  syncHighlight();
}

function closePopup() {
  if (!pinned) return;
  const {button} = pinned;
  setPinned(undefined);
  button.focus({preventScroll: true});
}

function syncHighlight() {
  const next = pointer ?? focus ?? pinned;
  const source = pointer?.panel === families ? families : undefined;
  const filterChanged = source !== hoverSource;
  if (next === active && !filterChanged) return;
  if (filterChanged) {
    for (const panel of panels) delete panel.list.dataset.hoverFilter;
    for (const [list, scrollTop] of unfilteredScroll) list.scrollTop = scrollTop;
    unfilteredScroll.clear();
    hoverSource = source;
  }
  for (const button of highlighted) delete button.dataset.match;
  highlighted = [];
  active = next;
  if (!active) return;
  for (const panel of panels) {
    let matches;
    if (panel === active.panel) matches = panel.rows.get(active.name);
    else if (active.panel === families) {
      matches = [...panel.rows].filter(([name]) => active.row.memberNames.has(name)).flatMap(([, buttons]) => buttons);
    } else if (panel === families) matches = panel.rows.get(codeName(active.row.family ?? ''));
    else matches = panel.rows.get(active.name);
    if (!matches?.length) continue;
    for (const button of matches) button.dataset.match = panel === active.panel ? 'source' : 'peer';
    highlighted.push(...matches);
    if (!source && panel !== active.panel) reveal(panel.list, matches[0]);
  }
  if (source && filterChanged) {
    for (const panel of panels) {
      if (panel === source) continue;
      unfilteredScroll.set(panel.list, panel.list.scrollTop);
      panel.list.dataset.hoverFilter = 'related';
      panel.list.scrollTop = 0;
    }
  }
}

function span(className, text) {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}

function chartRow(panel, row, maximum, tabbable) {
  const value = panel === fusion ? scoreNumber.format(row.value)
    : panel === families ? row.value === null ? '—' : percent.format(row.value)
    : number.format(row.value);
  const valueLabel = panel === fusion ? 'Puntuación RRF ' + value
    : panel === families ? 'Cobertura media ' + value : value + ' documentos';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chart-code';
  button.tabIndex = tabbable ? 0 : -1;
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', tooltip.id);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-label', [row.label, row.title, valueLabel].join(' · '));
  const track = span('chart-track', '');
  const fill = span('chart-bar', '');
  fill.style.clipPath = 'inset(0 ' + (1 - (row.value ?? 0) / maximum) * 100 + '% 0 0 round .2rem)';
  fill.setAttribute('aria-hidden', 'true');
  fill.append(span('chart-bar-title', row.title));
  track.append(span('chart-bar-title', row.title), fill);
  button.append(span(row.changed ? 'chart-code-id changed' : 'chart-code-id', row.label),
    track, span('chart-count', value));

  const name = codeName(row.title);
  const reference = {panel, name, button, row};
  panel.rows.set(name, [...(panel.rows.get(name) ?? []), button]);
  button.addEventListener('pointerenter', event => {
    if (event.pointerType === 'touch') return;
    pointer = reference;
    syncHighlight();
  });
  button.addEventListener('pointerleave', () => {
    requestAnimationFrame(() => {
      if (pointer !== reference) return;
      pointer = undefined;
      syncHighlight();
    });
  });
  button.addEventListener('focus', () => {
    panel.list.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
    button.tabIndex = 0;
    if (button.matches(':focus-visible')) focus = reference;
    syncHighlight();
  });
  button.addEventListener('blur', () => {
    if (focus === reference) focus = undefined;
    syncHighlight();
  });
  button.addEventListener('click', () => setPinned(pinned === reference ? undefined : reference));

  const item = document.createElement('li');
  item.append(button);
  return item;
}

function renderPanel(panel, rows, maximum) {
  panel.rows.clear();
  panel.list.replaceChildren(...rows.map((row, index) => chartRow(panel, row, maximum, index === 0)));
}

for (const panel of panels) {
  panel.list.addEventListener('keydown', event => {
    const row = event.target.closest('li');
    if (!row) return;
    const target = {
      ArrowDown: row.nextElementSibling,
      ArrowUp: row.previousElementSibling,
      Home: panel.list.firstElementChild,
      End: panel.list.lastElementChild
    }[event.key]?.firstElementChild;
    if (!target) return;
    event.preventDefault();
    pointer = undefined;
    syncHighlight();
    target.focus({preventScroll: true});
    reveal(panel.list, target);
    positionTooltip();
  });
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closePopup();
});
document.addEventListener('pointerdown', event => {
  if (pinned && !pinned.button.contains(event.target) && !tooltip.contains(event.target)) setPinned(undefined);
});
window.addEventListener('resize', () => {
  tooltip.style.removeProperty('--compare-popup-top');
  positionTooltip();
});

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

async function loadComparison() {
  try {
    const [arxivData, scopusData, familyDefinitions] = await Promise.all([
      loadJson('./arxiv.json'),
      loadJson('./scopus.json'),
      loadJson('./families.json')
    ]);
    const datasets = [arxivData, scopusData];
    const familyByCode = new Map(familyDefinitions.flatMap(([title, , codes]) => codes.map(code => [code, title])));
    const ranking = datasets.map(data => ranked(data.codes));
    const maximum = Math.max(1, ...ranking.map(rows => rows[0]?.count ?? 0));
    const fused = fusedRanking(ranking);
    const fusedNames = new Set(fused.map(row => codeName(row.title)));
    const sourcesByName = new Map();
    [arxiv, scopus].forEach((panel, index) => {
      panel.version.textContent = 'Versión ' + datasets[index].version;
      const source = index === 0 ? 'arXiv' : 'Scopus';
      const rows = ranking[index].map(code => {
        const name = codeName(code.title);
        const documents = [...code.documents].sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
        const details = {source, corpus: panel.id, code: code.id,
          description: code.description?.trim(), documents};
        const combined = sourcesByName.get(name) ?? [];
        combined.push(details);
        sourcesByName.set(name, combined);
        const family = fusedNames.has(name) ? familyByCode.get(code.id) : undefined;
        return {...code, label: code.id, value: code.count, sources: [details], family};
      });
      renderPanel(panel, rows, maximum);
    });
    const fusedRows = fused.map(row => {
      const sources = sourcesByName.get(codeName(row.title));
      const family = sources.map(source => familyByCode.get(source.code)).find(Boolean);
      return {...row, sources, family};
    });
    renderPanel(fusion, fusedRows, fusedRows[0]?.value ?? 1);
    renderPanel(families, familyRanking(fusedRows, datasets, familyDefinitions), 1);
    const unclassified = fusedRows.filter(row => !row.family).length;
    status.hidden = unclassified === 0;
    if (unclassified) status.textContent = number.format(unclassified) + ' códigos con documentos sin agrupar.';
    downloadLink.hidden = false;
  } catch (error) {
    console.error('No se pudo cargar la comparación.', error);
    status.textContent = 'No se pudieron cargar las gráficas. Volvé a cargar la página.';
  }
}

loadComparison();
