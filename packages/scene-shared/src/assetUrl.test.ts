import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetUrl, resolveAssetUrls } from './assetUrl';

describe('assetUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('resolves root-relative paths against BASE_URL with trailing slash', () => {
    vi.stubEnv('BASE_URL', '/LivingRoomTag/');
    expect(assetUrl('/models/sofa.glb')).toBe('/LivingRoomTag/models/sofa.glb');
    expect(assetUrl('/scene.json')).toBe('/LivingRoomTag/scene.json');
  });

  it('adds a separator when BASE_URL does not end with a slash', () => {
    vi.stubEnv('BASE_URL', '/subpath');
    expect(assetUrl('/models/lamp.glb')).toBe('/subpath/models/lamp.glb');
  });

  it('resolves root-relative paths against relative BASE_URL', () => {
    vi.stubEnv('BASE_URL', './');
    expect(assetUrl('/textures/floor.jpg')).toBe('./textures/floor.jpg');
  });

  it('leaves non-root-relative URLs unchanged', () => {
    vi.stubEnv('BASE_URL', '/LivingRoomTag/');
    expect(assetUrl('https://example.com/a.glb')).toBe('https://example.com/a.glb');
    expect(assetUrl('http://localhost/a.glb')).toBe('http://localhost/a.glb');
    expect(assetUrl('//cdn.example.com/a.glb')).toBe('//cdn.example.com/a.glb');
    expect(assetUrl('data:image/png;base64,abc')).toBe('data:image/png;base64,abc');
    expect(assetUrl('blob:https://example.com/123')).toBe('blob:https://example.com/123');
    expect(assetUrl('./models/sofa.glb')).toBe('./models/sofa.glb');
    expect(assetUrl('models/sofa.glb')).toBe('models/sofa.glb');
  });
});

describe('resolveAssetUrls', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('recursively rewrites root-relative strings inside nested objects and arrays', () => {
    vi.stubEnv('BASE_URL', './');
    const input = {
      name: 'Living Room',
      floorTexture: '/textures/wood.jpg',
      count: 3,
      empty: null,
      active: true,
      items: [
        { id: 'sofa', modelUrl: '/models/sofa.glb', external: 'https://cdn.test/x.glb' },
        { id: 'lamp', modelUrl: '/models/lamp.glb', tags: ['/a', 'plain'] },
      ],
    };

    expect(resolveAssetUrls(input)).toEqual({
      name: 'Living Room',
      floorTexture: './textures/wood.jpg',
      count: 3,
      empty: null,
      active: true,
      items: [
        { id: 'sofa', modelUrl: './models/sofa.glb', external: 'https://cdn.test/x.glb' },
        { id: 'lamp', modelUrl: './models/lamp.glb', tags: ['./a', 'plain'] },
      ],
    });
  });
});
