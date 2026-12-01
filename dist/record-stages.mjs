// Stage indices cross the generated iframe boundary. Stored records and each
// version's lane layout carry independent stable keys in the studio.
function stageIndex(value, length) {
  return Number.isInteger(value) && value >= 0 ? Math.min(value, length - 1) : 0;
}

export function revisionLaneKeys(labels, previous, makeKey) {
  const oldLabels = previous?.spec.lanes || [];
  const oldKeys = previous?.laneKeys || [];
  const available = new Set(oldKeys);
  const keys = labels.map(label => {
    const index = oldLabels.indexOf(label);
    const key = oldKeys[index];
    if (!key) return null;
    available.delete(key);
    return key;
  });
  // Match all unchanged names before treating an unmatched name as a rename.
  // Prefer the same position and otherwise pair remaining names in old order.
  keys.forEach((key, index) => {
    if (key || !available.has(oldKeys[index])) return;
    keys[index] = oldKeys[index];
    available.delete(oldKeys[index]);
  });
  const remaining = [...available];
  return keys.map(key => key || remaining.shift() || makeKey());
}

function visibleIndex(row, keys) {
  if (!row.stageKey) return stageIndex(row.stage, keys.length);
  const index = keys.indexOf(row.stageKey);
  // A removed lane is shown in the last visible lane until explicitly moved.
  return index < 0 ? keys.length - 1 : index;
}

export function visibleRows(rows, keys) {
  if (!keys) return rows;
  return rows.filter(row => row && typeof row.id === 'string').map(row => {
    const {stageKey, ...visible} = row;
    visible.stage = visibleIndex(row, keys);
    return visible;
  });
}

export function storeRows(incoming, prior, keys) {
  if (!keys) return incoming;
  const oldById = new Map(prior.filter(row => row && typeof row.id === 'string').map(row => [row.id, row]));
  return incoming.map(row => {
    const stage = stageIndex(row.stage, keys.length);
    const old = oldById.get(row.id);
    const keep = old?.stageKey && visibleIndex(old, keys) === stage;
    return {...row, stage, stageKey:keep ? old.stageKey : keys[stage]};
  });
}

// The runtime offers one undo after deletion. Keep just the removed identities
// for that iframe so restoring a hidden record does not assign its fallback lane.
export function removedStageRows(prior, incoming) {
  const present = new Set(incoming.map(row => row.id));
  return prior.filter(row => row?.stageKey && !present.has(row.id))
    .map(({id,stageKey,stage}) => ({id,stageKey,stage}));
}

export function countHiddenStages(rows, keys) {
  if (!keys) return 0;
  return rows.filter(row => row?.stageKey && !keys.includes(row.stageKey)).length;
}

export function migrateProjectStages(project, makeKey) {
  const lastByDataset = new Map();
  for (const version of project.versions) {
    if (!Array.isArray(version.spec.lanes)) continue;
    const dataset = version.dataset || version.spec.kind;
    const labels = version.spec.lanes;
    const valid = Array.isArray(version.laneKeys) && version.laneKeys.length === labels.length &&
      version.laneKeys.every(key => typeof key === 'string' && key) && new Set(version.laneKeys).size === labels.length;
    if (!valid) {
      const restored = /^恢复 v(\d+)$/u.exec(version.label);
      const source = restored && project.versions[Number(restored[1]) - 1];
      if (source?.laneKeys && (source.dataset || source.spec.kind) === dataset &&
        JSON.stringify(source.spec.lanes) === JSON.stringify(labels)) version.laneKeys = [...source.laneKeys];
      else version.laneKeys = revisionLaneKeys(labels, lastByDataset.get(dataset), makeKey);
    }
    lastByDataset.set(dataset, version);
  }
  // Legacy numeric-only rows describe the latest saved layout for that dataset.
  // Retain their last visible interpretation and attach keys before any new edit.
  for (const [dataset, version] of lastByDataset) {
    const rows = project.rows[dataset];
    if (!Array.isArray(rows) || !rows.some(row => row && !row.stageKey)) continue;
    project.rows[dataset] = rows.map(row => row && !row.stageKey
      ? {...row, stageKey:version.laneKeys[stageIndex(row.stage, version.laneKeys.length)]}
      : row);
  }
}
