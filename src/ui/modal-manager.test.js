import { describe, it, expect, beforeEach, vi } from 'vitest';
import { registerModal, openModal, closeActiveModal, isModalOpen } from './modal-manager.js';

describe('modal manager', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      activeElement: null,
      body: { style: {} },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  it('closes once when onClose calls back into closeActiveModal', () => {
    const onClose = vi.fn(() => closeActiveModal());
    registerModal('image-preview', { onClose });
    openModal('image-preview');

    closeActiveModal();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(isModalOpen()).toBe(false);
  });
});
