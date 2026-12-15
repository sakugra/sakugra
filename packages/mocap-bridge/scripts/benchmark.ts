/**
 * Prints the robustness benchmark as the Markdown table STATE.md carries.
 *   node packages/mocap-bridge/scripts/benchmark.ts
 */
import { formatBenchmark, runBenchmark } from '../src/index.ts';

process.stdout.write(formatBenchmark(runBenchmark()));
