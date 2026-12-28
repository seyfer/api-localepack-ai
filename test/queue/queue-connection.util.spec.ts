import { describe, it, expect } from 'vitest';
import { buildQueueConnectionFromUrl } from '../../src/queue/util/queue-connection.util';

describe('buildQueueConnectionFromUrl', () => {
  it('should parse a plain redis:// URL', () => {
    const result = buildQueueConnectionFromUrl('redis://myhost:6380');
    expect(result).toEqual({
      host: 'myhost',
      port: 6380,
      username: undefined,
      password: undefined,
      tls: undefined,
    });
  });

  it('should default port to 6379 when not specified', () => {
    const result = buildQueueConnectionFromUrl('redis://localhost');
    expect(result.host).toBe('localhost');
    expect(result.port).toBe(6379);
  });

  it('should enable TLS for rediss:// protocol', () => {
    const result = buildQueueConnectionFromUrl('rediss://secure-host:6380');
    expect(result.tls).toEqual({});
    expect(result.host).toBe('secure-host');
  });

  it('should not enable TLS for redis:// protocol', () => {
    const result = buildQueueConnectionFromUrl('redis://plain-host');
    expect(result.tls).toBeUndefined();
  });

  it('should extract username and password from URL', () => {
    const result = buildQueueConnectionFromUrl(
      'redis://admin:s3cret@myhost:6379',
    );
    expect(result.username).toBe('admin');
    expect(result.password).toBe('s3cret');
  });

  it('should extract password without username', () => {
    const result = buildQueueConnectionFromUrl('redis://:mypassword@host:6379');
    expect(result.username).toBeUndefined();
    expect(result.password).toBe('mypassword');
  });

  it('should return undefined for empty username and password', () => {
    const result = buildQueueConnectionFromUrl('redis://host:6379');
    expect(result.username).toBeUndefined();
    expect(result.password).toBeUndefined();
  });

  it('should handle rediss with credentials and custom port', () => {
    const result = buildQueueConnectionFromUrl(
      'rediss://user:pass@tls-host:6390',
    );
    expect(result).toEqual({
      host: 'tls-host',
      port: 6390,
      username: 'user',
      password: 'pass',
      tls: {},
    });
  });
});
