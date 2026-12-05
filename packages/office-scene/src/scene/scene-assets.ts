import { SCENE_ASSET_URLS } from '../asset-manifest.ts';
import { clearSceneGLTF, preloadSceneGLTF } from '../scene-gltf.ts';

export const preloadSceneAssets = (): void => {
  for (const url of Object.values(SCENE_ASSET_URLS)) preloadSceneGLTF(url);
};

export const clearSceneAssets = (): void => {
  for (const url of Object.values(SCENE_ASSET_URLS)) clearSceneGLTF(url);
};
