import assert from 'node:assert/strict';
import test from 'node:test';

const strategyModule =
  await import('../../dist/modules/spaces/location/space-location.strategy.js');
const pick = (name) => strategyModule[name] ?? strategyModule.default[name];
const createSpaceLocationStrategy = pick('createSpaceLocationStrategy');

const DISKS = '/run/desktop/mnt/host';
const ROOTS = ['/home', '/mnt', '/media', '/run/media', DISKS];
const linux = createSpaceLocationStrategy('linux', ROOTS, '/home/ana');
const windows = createSpaceLocationStrategy('windows', ROOTS, 'C:\\Users\\Ana');

function problemOf(strategy, path) {
  try {
    strategy.resolve(path);
    return null;
  } catch (error) {
    return error.problem;
  }
}

test('Linux acepta una carpeta dentro de las raíces permitidas y la normaliza', () => {
  const same = (path) => ({ path, source: path });

  assert.deepEqual(linux.resolve('/home/ana/Cubik'), same('/home/ana/Cubik'));
  assert.deepEqual(linux.resolve('  /home/ana//Cubik/  '), same('/home/ana/Cubik'));
  assert.deepEqual(linux.resolve('/home/ana/Fotos/../Cubik'), same('/home/ana/Cubik'));
  assert.deepEqual(linux.resolve('/mnt/disco'), same('/mnt/disco'));
  assert.deepEqual(linux.resolve('/run/media/ana/USB'), same('/run/media/ana/USB'));
  assert.equal(linux.suggest(), '/home/ana/Cubik');
  // The folder where Docker Desktop keeps Windows disks is not a Linux root.
  assert.deepEqual(linux.allowedRoots, ['/home', '/mnt', '/media', '/run/media']);
});

test('Linux rechaza lo que no debe montarse', () => {
  const problem = (path) => problemOf(linux, path);

  assert.equal(problem('Cubik'), 'path_not_absolute');
  assert.equal(problem('~/Cubik'), 'path_not_absolute');
  assert.equal(problem('/home/ana/Cubik\n/etc'), 'path_invalid');

  // Outside the allowed roots, directly or by climbing out of one.
  assert.equal(problem('/'), 'path_outside_roots');
  assert.equal(problem('/etc'), 'path_outside_roots');
  assert.equal(problem('/var/run/docker.sock'), 'path_outside_roots');
  assert.equal(problem('/home/ana/../../etc'), 'path_outside_roots');
  assert.equal(problem('/homework/ana'), 'path_outside_roots');
  assert.equal(problem('/home'), 'path_outside_roots');
  assert.equal(problem(`${DISKS}/c/Users/Ana/Cubik`), 'path_outside_roots');

  // A whole home, or every disk a user has plugged in, is too much.
  assert.equal(problem('/home/ana'), 'path_too_broad');
  assert.equal(problem('/run/media/ana'), 'path_too_broad');

  // Hidden folders hold credentials.
  assert.equal(problem('/home/ana/.ssh'), 'path_hidden');
  assert.equal(problem('/home/ana/Cubik/.config/x'), 'path_hidden');
});

test('Linux sabe desde dónde se puede crear una carpeta que falta', () => {
  assert.equal(linux.creationBase('/home/ana/Fotos/2026'), '/home/ana/Fotos');
  assert.equal(linux.creationBase('/home/ana/Cubik'), '/home/ana');
  // Never from /home itself: that would create a home.
  assert.equal(linux.creationBase('/home/ana'), null);
  assert.equal(linux.creationBase('/run/media/ana'), null);
  assert.equal(linux.creationBase('/mnt/disco'), '/mnt');
  assert.equal(linux.creationBase('/mnt'), null);

  assert.equal(linux.overlaps('/home/ana/Cubik', '/home/ana/Cubik'), true);
  assert.equal(linux.overlaps('/home/ana/Cubik', '/home/ana/Cubik/Fotos'), true);
  assert.equal(linux.overlaps('/home/ana/Cubik/Fotos', '/home/ana/Cubik'), true);
  assert.equal(linux.overlaps('/home/ana/Cubik', '/home/ana/Cubik2'), false);
  // Linux tells upper and lower case apart.
  assert.equal(linux.overlaps('/home/ana/Cubik', '/home/ana/cubik'), false);
});

test('Windows traduce la ruta a la que Docker Desktop monta', () => {
  assert.deepEqual(windows.resolve('C:\\Users\\Ana\\Cubik'), {
    path: 'C:\\Users\\Ana\\Cubik',
    source: `${DISKS}/c/Users/Ana/Cubik`,
  });
  // Lower-case disk, forward slashes, repeated and trailing separators, `..`.
  assert.deepEqual(windows.resolve('  c:/Users//Ana/Fotos/../Cubik\\  '), {
    path: 'C:\\Users\\Ana\\Cubik',
    source: `${DISKS}/c/Users/Ana/Cubik`,
  });
  // "Copy as path" in the file explorer adds the quotes.
  assert.equal(
    windows.resolve('"D:\\Mis archivos\\Cubik"').source,
    `${DISKS}/d/Mis archivos/Cubik`,
  );
  assert.equal(windows.resolve('D:\\Cubik').path, 'D:\\Cubik');
  assert.equal(windows.resolve('C:\\Datos').source, `${DISKS}/c/Datos`);
  assert.equal(windows.suggest(), 'C:\\Users\\Ana\\Cubik');
  // Every disk is allowed, and Windows has no path that says so.
  assert.deepEqual(windows.allowedRoots, []);
});

test('Windows rechaza lo que no debe montarse', () => {
  const problem = (path) => problemOf(windows, path);

  assert.equal(problem('Cubik'), 'path_not_absolute');
  assert.equal(problem('C:Cubik'), 'path_not_absolute');
  assert.equal(problem('/home/ana/Cubik'), 'path_not_absolute');
  assert.equal(problem('\\\\servidor\\compartida\\Cubik'), 'path_not_absolute');

  assert.equal(problem('C:\\Users\\Ana\\Cubik\n'.concat('x')), 'path_invalid');
  assert.equal(problem('C:\\Users\\Ana\\Cu*bik'), 'path_invalid');
  assert.equal(problem('C:\\Users\\Ana\\Cubik:oculto'), 'path_invalid');
  assert.equal(problem('C:\\Users\\Ana\\Cubik.\\x'), 'path_invalid');
  assert.equal(problem('C:\\Users\\Ana\\NUL'), 'path_invalid');
  assert.equal(problem('C:\\Users\\Ana\\con.txt'), 'path_invalid');
  assert.equal(problem('C:\\..\\Windows'), 'path_invalid');

  // A whole disk, every profile or a whole profile is too much.
  assert.equal(problem('C:\\'), 'path_too_broad');
  assert.equal(problem('D:/'), 'path_too_broad');
  assert.equal(problem('C:\\Users'), 'path_too_broad');
  assert.equal(problem('c:\\users\\ana'), 'path_too_broad');
  assert.equal(problem('C:\\Users\\Ana\\Cubik\\..'), 'path_too_broad');

  // Windows' own folders, whatever the case or the alias used.
  assert.equal(problem('C:\\Windows\\Temp'), 'path_system');
  assert.equal(problem('c:\\WINDOWS'), 'path_system');
  assert.equal(problem('C:\\Program Files\\Cubik'), 'path_system');
  assert.equal(problem('C:\\ProgramData\\Cubik'), 'path_system');
  assert.equal(problem('D:\\$Recycle.Bin\\x'), 'path_system');
  assert.equal(problem('C:\\Datos\\..\\Windows'), 'path_system');
  assert.equal(problem('C:\\PROGRA~1\\Cubik'), 'path_invalid');

  // Where programs keep sessions and saved passwords.
  assert.equal(problem('C:\\Users\\Ana\\AppData\\Roaming'), 'path_hidden');
  assert.equal(problem('C:\\Users\\Ana\\.ssh'), 'path_hidden');
  assert.equal(problem('D:\\Cubik\\.git'), 'path_hidden');
});

test('Windows respeta unas raíces más estrechas y las muestra a su manera', () => {
  const narrow = createSpaceLocationStrategy(
    'windows',
    ['/home', `${DISKS}/d`, `${DISKS}/c/Users`],
    'C:\\Users\\Ana',
  );

  assert.deepEqual(narrow.allowedRoots, ['D:\\', 'C:\\Users']);
  assert.equal(narrow.resolve('D:\\Cubik').path, 'D:\\Cubik');
  assert.equal(narrow.resolve('C:\\USERS\\Ana\\Cubik').path, 'C:\\USERS\\Ana\\Cubik');
  assert.equal(problemOf(narrow, 'C:\\Datos'), 'path_outside_roots');
  assert.equal(problemOf(narrow, 'E:\\Cubik'), 'path_outside_roots');
});

test('Windows sabe desde dónde se puede crear una carpeta que falta', () => {
  assert.equal(
    windows.creationBase(`${DISKS}/c/Users/Ana/Fotos/2026`),
    `${DISKS}/c/Users/Ana/Fotos`,
  );
  assert.equal(windows.creationBase(`${DISKS}/c/Users/Ana/Cubik`), `${DISKS}/c/Users/Ana`);
  // Never from `Users` itself: that would create a profile.
  assert.equal(windows.creationBase(`${DISKS}/c/Users/Ana`), null);
  assert.equal(windows.creationBase(`${DISKS}/d/Cubik`), `${DISKS}/d`);
  // Never above a disk.
  assert.equal(windows.creationBase(`${DISKS}/d`), null);

  // Windows does not tell upper and lower case apart.
  assert.equal(windows.overlaps('C:\\Users\\Ana\\Cubik', 'c:\\users\\ana\\cubik'), true);
  assert.equal(windows.overlaps('C:\\Users\\Ana\\Cubik', 'C:\\Users\\Ana\\Cubik\\Fotos'), true);
  assert.equal(windows.overlaps('C:\\Users\\Ana\\Cubik', 'C:\\Users\\Ana\\Cubik2'), false);
  assert.equal(windows.overlaps('C:\\Cubik', 'D:\\Cubik'), false);
});

test('Los sistemas sin estrategia todavía no ofrecen ubicación', () => {
  assert.equal(createSpaceLocationStrategy('macos', ROOTS, ''), null);
  assert.equal(createSpaceLocationStrategy('linux', ROOTS, '').suggest(), null);
  assert.equal(createSpaceLocationStrategy('windows', ROOTS, '').suggest(), null);
  // Git Bash reports the home the Unix way, which is not a Windows path.
  assert.equal(createSpaceLocationStrategy('windows', ROOTS, '/c/Users/Ana').suggest(), null);
});
