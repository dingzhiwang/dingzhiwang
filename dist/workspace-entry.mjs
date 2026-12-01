import { seedRecords } from './compiler.mjs';

const entryVersion = 2;

export function createWorkspace(makeProject, makeId) {
  const project = makeProject();
  return { format: 1, entryVersion, stamp: makeId(), active: project.id, projects: [project] };
}

function isUntouchedSample(project) {
  if (project?.versions.length !== 1 || project.messages.some(message => message.role === 'user')) return false;
  const [version] = project.versions;
  if (version.engine !== '示例项目' || version.spec.kind !== 'reading') return false;

  const dataset = version.dataset || 'reading';
  const rows = project.rows[dataset];
  const seeds = seedRecords('reading');
  if (!Array.isArray(rows) || rows.length !== seeds.length) return false;
  if (Object.entries(project.rows).some(([key, data]) => key !== dataset && data?.length)) return false;

  // Compare actual book data, independent of storage metadata/property order.
  // If numeric and keyed stages disagree, preserve the current project.
  return seeds.every((seed, index) => {
    const row = rows[index];
    return row?.id === seed.id && row.title === seed.title && row.byline === seed.byline &&
      row.stage === seed.stage && (!row.stageKey || !version.laneKeys || row.stageKey === version.laneKeys[seed.stage]);
  });
}

export function prepareEntry(state, { makeProject }) {
  if (state.entryVersion >= entryVersion) return false;
  const active = state.projects.find(project => project.id === state.active);
  if (isUntouchedSample(active)) {
    let blank = state.projects.find(project => project.versions.length === 0 && project.messages.length === 0 &&
      Object.values(project.rows).every(rows => Array.isArray(rows) && rows.length === 0));
    if (!blank) {
      blank = makeProject();
      state.projects.push(blank);
    }
    state.active = blank.id;
  }
  state.entryVersion = entryVersion;
  return true;
}
