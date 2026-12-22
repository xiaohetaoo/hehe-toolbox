'use strict';
/* JWT 调试器纯逻辑回归：解析、时间声明、HS/RS/ES 验签。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const JWT = require('../lib/jwt-debug');

const enc = (s) => new TextEncoder().encode(s);
const b64 = (obj) => JWT.b64urlEncode(enc(JSON.stringify(obj)));
const tokenOf = (header, payload, sig) => b64(header) + '.' + b64(payload) + '.' + (sig || '');

t('JWT 解析三段结构并剥离 Bearer 前缀', () => {
  const tok = tokenOf({ alg: 'HS256', typ: 'JWT' }, { sub: '1', name: '核' }, 'abc');
  const got = JWT.parse('Bearer ' + tok);
  assert.strictEqual(got.header.alg, 'HS256');
  assert.strictEqual(got.payload.name, '核');
  assert.strictEqual(got.signingInput, tok.slice(0, tok.lastIndexOf('.')));
});
t('JWT 解析非法输入抛出可读错误', () => {
  assert.throws(() => JWT.parse(''), /请输入 JWT/);
  assert.throws(() => JWT.parse('a.b'), /三段/);
  assert.throws(() => JWT.parse('e30.bm90LWpzb24.eA'), /Payload/);
});
t('JWT 时间声明检查：有效 / 过期 / 尚未生效 / 无 exp', () => {
  const now = 1_700_000_000_000;
  const nowSec = now / 1000;
  assert.strictEqual(JWT.inspectClaims({ exp: nowSec + 60 }, now).status, 'valid');
  assert.strictEqual(JWT.inspectClaims({ exp: nowSec - 1 }, now).status, 'expired');
  assert.strictEqual(JWT.inspectClaims({ nbf: nowSec + 30 }, now).status, 'not-yet-valid');
  assert.strictEqual(JWT.inspectClaims({}, now).status, 'no-expiry');
});

(async () => {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  assert.ok(subtle, '当前 Node 缺少 globalThis.crypto.subtle');

  const secret = 'demo-secret';
  const input = b64({ alg: 'HS256' }) + '.' + b64({ sub: '1' });
  const hKey = await subtle.importKey('raw', enc(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await subtle.sign('HMAC', hKey, enc(input)));
  const hsTok = input + '.' + JWT.b64urlEncode(sig);
  const hsOk = await JWT.verify(hsTok, secret);
  const hsBad = await JWT.verify(hsTok, 'wrong');
  const hsTampered = await JWT.verify(b64({ alg: 'HS256' }) + '.' + b64({ sub: '2' }) + '.' + JWT.b64urlEncode(sig), secret);
  t('HS256 验签：正确密钥通过，错误密钥/篡改载荷失败', () => {
    assert.strictEqual(hsOk.ok, true, hsOk.message);
    assert.strictEqual(hsOk.alg, 'HS256');
    assert.strictEqual(hsBad.ok, false);
    assert.strictEqual(hsBad.reason, 'bad-signature');
    assert.strictEqual(hsTampered.ok, false);
    assert.strictEqual(hsTampered.reason, 'bad-signature');
  });

  const rsPair = await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const spki = new Uint8Array(await subtle.exportKey('spki', rsPair.publicKey));
  const pem = '-----BEGIN PUBLIC KEY-----\n' + Buffer.from(spki).toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END PUBLIC KEY-----';
  const jwk = await subtle.exportKey('jwk', rsPair.publicKey);
  const rsInput = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ sub: 'rs' });
  const rsSig = new Uint8Array(await subtle.sign('RSASSA-PKCS1-v1_5', rsPair.privateKey, enc(rsInput)));
  const rsTok = rsInput + '.' + JWT.b64urlEncode(rsSig);
  const rsPem = await JWT.verify(rsTok, pem);
  const rsJwk = await JWT.verify(rsTok, JSON.stringify(jwk));
  const rsBad = await JWT.verify(b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ sub: 'changed' }) + '.' + JWT.b64urlEncode(rsSig), pem);
  t('RS256 支持 PEM 与 JWK 公钥验签，篡改失败', () => {
    assert.strictEqual(rsPem.ok, true, rsPem.message);
    assert.strictEqual(rsJwk.ok, true, rsJwk.message);
    assert.strictEqual(rsBad.ok, false);
  });

  const ecPair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const ecSpki = new Uint8Array(await subtle.exportKey('spki', ecPair.publicKey));
  const ecPem = '-----BEGIN PUBLIC KEY-----\n' + Buffer.from(ecSpki).toString('base64') + '\n-----END PUBLIC KEY-----';
  const esInput = b64({ alg: 'ES256', typ: 'JWT' }) + '.' + b64({ sub: 'es' });
  const esSig = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ecPair.privateKey, enc(esInput)));
  const esTok = esInput + '.' + JWT.b64urlEncode(esSig);
  const esRes = await JWT.verify(esTok, ecPem);
  t('ES256 公钥 PEM 验签通过', () => {
    assert.strictEqual(esRes.ok, true, esRes.message);
  });

  const algNone = b64({ alg: 'none' }) + '.' + b64({ sub: '1' }) + '.';
  const noneRes = await JWT.verify(algNone, 'x');
  const protoRes = await JWT.verify(b64({ alg: 'constructor' }) + '.' + b64({ sub: '1' }) + '.eA', 'x');
  t('alg=none 与原型链属性名都被明确拒绝', () => {
    assert.strictEqual(noneRes.ok, false);
    assert.strictEqual(noneRes.reason, 'unsupported-alg');
    assert.strictEqual(protoRes.ok, false);
    assert.strictEqual(protoRes.reason, 'unsupported-alg');
  });
  const badTok = await JWT.verify('not-a-jwt', 'x');
  t('非法令牌验签返回结构化 bad-token 失败，不抛异常', () => {
    assert.strictEqual(badTok.ok, false);
    assert.strictEqual(badTok.reason, 'bad-token');
    assert.ok(/令牌无法解析/.test(badTok.message));
    assert.strictEqual(badTok.header, null);
  });
  t('JWT 输入校验、Base64URL 失败分支与声明边界', () => {
    assert.throws(() => JWT.b64urlDecode('a+b'), /不是合法的 Base64URL/);
    assert.throws(() => JWT.b64urlDecode('a'), /Base64URL 解码失败/);
    assert.throws(() => JWT.parse(null), /请输入 JWT/);
    assert.throws(() => JWT.parse('a.b.c.d'), /4 段/);
    assert.throws(() => JWT.parse('.e30.eA'), /Header为空/);
    assert.throws(() => JWT.parse(JWT.b64urlEncode(new Uint8Array([0xff])) + '.e30.eA'), /Header不是合法的 UTF-8/);
    assert.throws(() => JWT.parse(JWT.b64urlEncode(enc('[]')) + '.e30.eA'), /Header必须是 JSON 对象/);
    assert.throws(() => JWT.parse(JWT.b64urlEncode(enc('not json')) + '.e30.eA'), /Header不是合法的 JSON/);
    assert.throws(() => JWT.parse('e30.' + JWT.b64urlEncode(enc('"x"')) + '.eA'), /Payload必须是 JSON 对象/);
    assert.throws(() => JWT.parse('e30.e30.a+b'), /不是合法的 Base64URL/);
    const claims = JWT.inspectClaims({ exp: '1', iat: Infinity, nbf: 1.9 }, 'x');
    assert.strictEqual(claims.exp, null);
    assert.strictEqual(claims.iat, null);
    assert.strictEqual(claims.nbf, 1);
    assert.strictEqual(claims.status, 'no-expiry');
    const savedBtoa = globalThis.btoa;
    const savedAtob = globalThis.atob;
    try {
      globalThis.btoa = undefined;
      const encoded = JWT.b64urlEncode(new Uint8Array([251, 255]));
      assert.strictEqual(encoded, '-_8');
      globalThis.atob = undefined;
      assert.deepStrictEqual(Array.from(JWT.b64urlDecode(encoded)), [251, 255]);
      globalThis.atob = () => { throw new Error('boom'); };
      assert.throws(() => JWT.b64urlDecode('eA'), /Base64URL 解码失败/);
    } finally {
      globalThis.btoa = savedBtoa;
      globalThis.atob = savedAtob;
    }
  });

  const badAlgTok = await JWT.verify(b64({ typ: 'JWT' }) + '.' + b64({ sub: '1' }) + '.eA', 'x');
  const noSigTok = await JWT.verify(tokenOf({ alg: 'HS256' }, { sub: '1' }), secret);
  const wrongAlg = await JWT.verify(hsTok, secret, { expectedAlg: 'HS512' });
  const emptyKey = await JWT.verify(hsTok, '');
  t('JWT 验签参数校验：缺算法/无签名/算法不符/缺密钥', () => {
    assert.strictEqual(badAlgTok.reason, 'unsupported-alg');
    assert.ok(badAlgTok.message.includes('(缺失)'));
    assert.strictEqual(noSigTok.reason, 'no-signature');
    assert.strictEqual(wrongAlg.reason, 'alg-mismatch');
    assert.ok(wrongAlg.message.includes('HS512'));
    assert.strictEqual(emptyKey.reason, 'key-error');
    assert.ok(emptyKey.message.includes('请输入验签密钥'));
  });

  t('JWT 非对称密钥 PEM/JWK 错误归因', async () => {
    const rsTokDummy = tokenOf({ alg: 'RS256' }, { sub: 'x' }, 'eA');
    const pemBad = [
      ['not a pem', /PEM 格式不正确/],
      ['-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----', /暂不支持证书 PEM/],
      ['-----BEGIN PRIVATE KEY-----\nAA==\n-----END PRIVATE KEY-----', /不要贴私钥/],
      ['-----BEGIN RSA PRIVATE KEY-----\nAA==\n-----END RSA PRIVATE KEY-----', /不要贴私钥/],
      ['-----BEGIN EC PRIVATE KEY-----\nAA==\n-----END EC PRIVATE KEY-----', /不要贴私钥/],
      ['-----BEGIN DSA PUBLIC KEY-----\nAA==\n-----END DSA PUBLIC KEY-----', /不支持的 PEM 类型/],
    ];
    for (const [pemText, re] of pemBad) {
      const res = await JWT.verify(rsTokDummy, pemText);
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.reason, 'key-error');
      assert.ok(re.test(res.message), pemText + ' => ' + res.message);
    }
    const longPkcs1 = '-----BEGIN RSA PUBLIC KEY-----\n'
      + Buffer.alloc(200, 0x41).toString('base64') + '\n-----END RSA PUBLIC KEY-----';
    const wrapRes = await JWT.verify(rsTokDummy, longPkcs1);
    assert.strictEqual(wrapRes.ok, false);
    assert.strictEqual(wrapRes.reason, 'key-error');
    const jwkBad = [
      ['{bad', /JWK 不是合法 JSON/],
      ['{}', /kty 必须是 RSA 或 EC/],
      ['{"kty":"oct"}', /kty 必须是 RSA 或 EC/],
      ['{"kty":"RSA","d":"x"}', /包含私钥参数 d/],
    ];
    for (const [jwkText, re] of jwkBad) {
      const res = await JWT.verify(rsTokDummy, jwkText);
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.reason, 'key-error');
      assert.ok(re.test(res.message), jwkText + ' => ' + res.message);
    }
  });

  done();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});