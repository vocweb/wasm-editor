import { readToolbarLayoutProfile } from '../checks/toolbar-layout.mjs';

export async function toolbarLayoutProfile(root) {
  const { file } = await readToolbarLayoutProfile(root);
  return {
    name: 'toolbar-layout-profile',
    resolveId(id) {
      if (id === 'virtual:toolbar-layout-profile') return file;
    },
  };
}
