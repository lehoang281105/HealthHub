// Identity owns its key volume. Only the public JWK is served to Gateway.
const fs = require('node:fs');
const { generateKeyPairSync, createPublicKey } = require('node:crypto');
const { spawn } = require('node:child_process');
const privatePath = process.env.JWT_PRIVATE_KEY_PATH ||= '/var/lib/healthhub/keys/private.pem';
const publicPath = process.env.JWT_PUBLIC_KEY_PATH ||= '/var/lib/healthhub/keys/public.pem';

function createOnce(path, pem, mode) {
  const tmp = path + '.' + require('node:crypto').randomUUID();
  fs.writeFileSync(tmp, pem, { mode, flag: 'wx' });
  try { fs.linkSync(tmp, path); }
  catch (err) { if (err.code !== 'EEXIST') throw err; }
  finally { fs.unlinkSync(tmp); }
}

if (!fs.existsSync(privatePath)) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  createOnce(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }), 0o600);
}
const pub = createPublicKey(fs.readFileSync(privatePath)).export({ format: 'pem', type: 'spki' });
if (!fs.existsSync(publicPath)) createOnce(publicPath, pub, 0o644);
if (createPublicKey(fs.readFileSync(publicPath)).export({ format: 'pem', type: 'spki' }) !== pub)
  throw new Error('Identity public and private keys do not match');
const [command, ...args] = process.argv.slice(2);
const child = spawn(command, args, { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.once('exit', code => process.exit(code ?? 1));
