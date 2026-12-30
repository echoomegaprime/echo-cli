import { parentPort, workerData } from 'node:worker_threads';
import { Workspace } from './workspace.js';

if (parentPort) {
  const { root, excluded, query } = workerData;
  const workspace = new Workspace(root, excluded);
  if (workspace.root !== root) throw new Error('Workspace identity changed.');
  parentPort.postMessage(workspace.search(query));
}
