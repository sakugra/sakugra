// Regenerate vault/ files + vault/index.json from the catalog: `node packages/asset-vault/src/cli.ts [repoRoot]`.
import { verifyVaultIntegrity, writeVault } from './node.ts';

const root = process.argv[2] ?? process.cwd();
console.log(`wrote ${writeVault(root).length} vault files`);
const r = verifyVaultIntegrity(root);
console.log(r.ok ? `vault integrity ok (${r.checked} assets)` : r.errors.join('\n'));
process.exitCode = r.ok ? 0 : 1;
