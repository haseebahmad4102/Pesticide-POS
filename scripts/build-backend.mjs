// Builds the C++ backend into backend/build/.
// Uses the portable toolchain in tools/venv when present, otherwise whatever CMake and
// C++ compiler are already installed (for example Visual Studio 2022).
//   node scripts/build-backend.mjs          build
//   node scripts/build-backend.mjs --test   build and run the tests
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'backend')
const build = path.join(source, 'build')
const site = path.join(root, 'tools', 'venv', 'Lib', 'site-packages')
const zig = path.join(site, 'ziglang', 'zig.exe')
const portable = existsSync(zig)

const cmake = portable ? path.join(site, 'cmake', 'data', 'bin', 'cmake.exe') : 'cmake'
const run = (exe, args) => execFileSync(exe, args, { stdio: 'inherit', cwd: root })
const forward = (p) => p.replace(/\\/g, '/')

const configure = ['-S', source, '-B', build, '-DCMAKE_BUILD_TYPE=Release']
if (portable) {
  configure.push(
    '-G', 'Ninja',
    `-DCMAKE_MAKE_PROGRAM=${forward(path.join(root, 'tools', 'venv', 'Scripts', 'ninja.exe'))}`,
    `-DCMAKE_TOOLCHAIN_FILE=${forward(path.join(source, 'zig-toolchain.cmake'))}`,
    `-DZIG_EXE=${forward(zig)}`,
  )
}
run(cmake, configure)
run(cmake, ['--build', build, '--config', 'Release', '--parallel'])

// Multi-configuration generators (Visual Studio) put binaries in a Release folder.
for (const name of ['pos-backend.exe', 'pos-tests.exe']) {
  const nested = path.join(build, 'Release', name)
  if (existsSync(nested)) copyFileSync(nested, path.join(build, name))
}

if (process.argv.includes('--test')) run(path.join(build, 'pos-tests.exe'), [])
