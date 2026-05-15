/* =============================================================================
   dashboard.js — ChoirVault User Dashboard
   Tab switching, scripts, bookmarks, downloads, profile, avatar, delete.
   Requires: utils.js, auth.js
   ============================================================================= */

'use strict';

(function (CV) {
  if (!CV) {
    console.error('[dashboard.js] window.CV not found. Ensure utils.js is loaded first.');
    return;
  }

  if (!CV.protectPage()) return;

  let state = {
    scripts: [],
    bookmarks: [],
    downloads: [],
    profile: null,
    scriptsTotal: 0,
    scriptsTotalDownloads: 0,
    scriptsTotalBookmarks: 0,
    deleteTarget: null,
  };

  const tabs = document.querySelectorAll('.dashboard-sidebar__link[data-tab]');
  const tabPanels = document.querySelectorAll('.dashboard-tab');
  const scriptsList = document.getElementById('scripts-list');
  const bookmarksGrid = document.getElementById('bookmarks-grid');
  const downloadsList = document.getElementById('downloads-list');
  const profileForm = document.getElementById('profile-form');
  const passwordForm = document.getElementById('password-form');
  const modalDelete = document.getElementById('modal-delete-script');
  const modalDeleteAccount = document.getElementById('modal-delete-account');
  const avatarWrap = document.getElementById('sidebar-avatar-upload');
  const avatarInput = document.getElementById('avatar-file-input');

  function switchTab(tabId) {
    tabs.forEach((t) => {
      t.classList.toggle('is-active', t.dataset.tab === tabId);
      t.setAttribute('aria-current', t.dataset.tab === tabId ? 'page' : null);
    });
    tabPanels.forEach((p) => p.classList.toggle('is-active', p.id === `tab-${tabId}`));
  }

  tabs.forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

  async function fetchDashboardData() {
    try {
      const [scriptsData, bookmarksData, downloadsData, profileData] = await Promise.all([
        CV.api.scripts.getMine({ limit: 50 }),
        CV.api.users.getMyBookmarks({ limit: 50 }),
        CV.api.users.getDownloadHistory({ limit: 50 }),
        CV.api.auth.getMe(),
      ]);

      state.scripts = scriptsData.scripts ?? [];
      state.bookmarks = bookmarksData.bookmarks ?? [];
      state.downloads = downloadsData.downloads ?? [];
      state.profile = profileData;
      state.scriptsTotal = scriptsData.total ?? state.scripts.length;
      state.scriptsTotalDownloads = (state.scripts || []).reduce((sum, s) => sum + (s.downloads ?? 0), 0);
      state.scriptsTotalBookmarks = 0;

      renderSidebarProfile();
      renderScriptsStats();
      renderScriptsList();
      renderBookmarks();
      renderDownloads();
      populateProfileForm();
    } catch (err) {
      console.error('[dashboard] fetchDashboardData:', err);
      CV.showToast('error', 'Load failed', err.message || 'Could not load dashboard.', 5000);
    }
  }

  function renderSidebarProfile() {
    const p = state.profile || CV.getUser();
    if (!p) return;
    const nameEl = document.getElementById('sidebar-full-name');
    const userEl = document.getElementById('sidebar-username');
    const avatarEl = document.getElementById('sidebar-avatar');
    const initialEl = document.getElementById('sidebar-avatar-initial');
    if (nameEl) nameEl.textContent = p.full_name || '—';
    if (userEl) userEl.textContent = p.username ? `@${p.username}` : '—';
    if (avatarEl) {
      initialEl.style.display = p.avatar_url ? 'none' : 'flex';
      avatarEl.querySelector('img')?.remove();
      if (p.avatar_url) {
        const img = document.createElement('img');
        img.src = p.avatar_url;
        img.alt = '';
        avatarEl.appendChild(img);
      } else {
        initialEl.textContent = (p.username || p.full_name || '?').charAt(0).toUpperCase();
      }
    }
  }

  function renderScriptsStats() {
    const totalEl = document.getElementById('stat-total-scripts');
    const downloadsEl = document.getElementById('stat-total-downloads');
    const bookmarksEl = document.getElementById('stat-total-bookmarks');
    if (totalEl) totalEl.textContent = CV.formatNumber(state.scriptsTotal);
    if (downloadsEl) downloadsEl.textContent = CV.formatNumber(state.scriptsTotalDownloads);
    if (bookmarksEl) bookmarksEl.textContent = state.scriptsTotalBookmarks || '—';
  }

  function renderScriptsList() {
    if (!scriptsList) return;
    if (state.scripts.length === 0) {
      scriptsList.innerHTML = `
        <div class="dashboard-empty">
          <span class="dashboard-empty__icon" aria-hidden="true">𝄽</span>
          <h2 class="dashboard-empty__title">No scripts yet</h2>
          <p class="dashboard-empty__desc">Upload your first script to share it with the choir community.</p>
          <a href="upload.html" class="btn btn-primary">Upload your first script</a>
        </div>
      `;
      return;
    }
    scriptsList.innerHTML = state.scripts.map((s) => {
      const badges = [s.voice_type, s.genre].filter(Boolean).map((b) => CV.renderBadge(b)).join('');
      return `
        <div class="dashboard-script-item" data-script-id="${CV.escapeHtml(s.id)}" role="listitem">
          <div class="dashboard-script-item__info">
            <h3 class="dashboard-script-item__title">${CV.escapeHtml(s.title)}</h3>
            <div class="dashboard-script-item__meta">
              ${badges}
              <span>${CV.formatNumber(s.downloads ?? 0)} downloads</span>
              <span>•</span>
              <span>${CV.formatDate(s.created_at)}</span>
            </div>
          </div>
          <div class="dashboard-script-item__actions">
            <label class="toggle-publish">
              <input type="checkbox" ${s.is_published ? 'checked' : ''} data-script-id="${CV.escapeHtml(s.id)}" aria-label="Toggle published" />
              ${s.is_published ? 'Published' : 'Draft'}
            </label>
            <a href="script-detail.html?id=${CV.escapeHtml(s.id)}" class="btn btn-ghost btn--icon" title="View" aria-label="View script" ${!s.is_published ? 'style="pointer-events:none;opacity:0.5" title="Publish to view"' : ''}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            </a>
            <a href="script-detail.html?id=${CV.escapeHtml(s.id)}" class="btn btn-ghost btn--icon" title="Edit" aria-label="Edit script">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </a>
            <button type="button" class="btn btn-ghost btn--icon btn-delete-script" data-script-id="${CV.escapeHtml(s.id)}" data-script-title="${CV.escapeHtml(s.title)}" title="Delete" aria-label="Delete script">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
            </button>
          </div>
        </div>
      `;
    }).join('');
    wireScriptActions();
  }

  function wireScriptActions() {
    if (!scriptsList) return;
    scriptsList.querySelectorAll('.btn-delete-script').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDeleteModal(btn.dataset.scriptId, btn.dataset.scriptTitle);
      });
    });
    scriptsList.querySelectorAll('.toggle-publish input').forEach((input) => {
      input.addEventListener('change', () => togglePublish(input.dataset.scriptId, input.checked));
    });
    scriptsList.querySelectorAll('.dashboard-script-item__actions a[title="Edit"]').forEach((a) => {
      const item = a.closest('.dashboard-script-item');
      const scriptId = item?.dataset.scriptId;
      const script = state.scripts.find((s) => s.id === scriptId);
      if (script && !script.is_published) {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          CV.showToast('info', 'Draft', 'Publish this script to make it viewable.', 3000);
        });
      }
    });
  }

  async function togglePublish(scriptId, isPublished) {
    try {
      await CV.api.scripts.update(scriptId, { is_published: isPublished });
      const s = state.scripts.find((x) => x.id === scriptId);
      if (s) s.is_published = isPublished;
      CV.showToast('success', 'Updated', isPublished ? 'Script published.' : 'Script set to draft.', 2500);
    } catch (err) {
      CV.showToast('error', 'Failed', err.message || 'Could not update.', 4000);
      renderScriptsList();
    }
  }

  function openDeleteModal(id, title) {
    state.deleteTarget = id;
    document.getElementById('modal-delete-script-name').textContent = title || 'this script';
    modalDelete?.classList.add('is-open');
    modalDelete?.setAttribute('aria-hidden', 'false');
  }

  function closeDeleteModal() {
    state.deleteTarget = null;
    modalDelete?.classList.remove('is-open');
    modalDelete?.setAttribute('aria-hidden', 'true');
  }

  document.getElementById('modal-delete-close')?.addEventListener('click', closeDeleteModal);
  document.getElementById('modal-delete-cancel')?.addEventListener('click', closeDeleteModal);
  document.getElementById('modal-delete-confirm')?.addEventListener('click', async () => {
    if (!state.deleteTarget) return;
    const btn = document.getElementById('modal-delete-confirm');
    btn?.classList.add('is-loading');
    btn?.setAttribute('aria-disabled', 'true');
    try {
      await CV.api.scripts.delete(state.deleteTarget);
      state.scripts = state.scripts.filter((s) => s.id !== state.deleteTarget);
      state.scriptsTotal = Math.max(0, state.scriptsTotal - 1);
      renderScriptsList();
      renderScriptsStats();
      CV.showToast('success', 'Deleted', 'Script removed.', 2500);
      closeDeleteModal();
    } catch (err) {
      CV.showToast('error', 'Delete failed', err.message || 'Could not delete.', 4000);
    } finally {
      btn?.classList.remove('is-loading');
      btn?.removeAttribute('aria-disabled');
    }
  });

  modalDelete?.addEventListener('click', (e) => { if (e.target === modalDelete) closeDeleteModal(); });

  function renderBookmarks() {
    if (!bookmarksGrid) return;
    if (state.bookmarks.length === 0) {
      bookmarksGrid.innerHTML = `
        <div class="dashboard-empty" style="grid-column:1/-1">
          <span class="dashboard-empty__icon" aria-hidden="true">♪</span>
          <h2 class="dashboard-empty__title">No bookmarks</h2>
          <p class="dashboard-empty__desc">Scripts you bookmark will appear here.</p>
          <a href="browse.html" class="btn btn-secondary">Browse Scripts</a>
        </div>
      `;
      return;
    }
    bookmarksGrid.innerHTML = state.bookmarks.map((b) => {
      const script = b.script;
      if (!script) return '';
      const profile = script.profiles ?? {};
      const composer = script.composer ? ` — ${CV.escapeHtml(script.composer)}` : '';
      const occasion = script.occasion && script.occasion !== 'General' ? script.occasion : null;
      return `
        <div class="card-browse" data-script-id="${CV.escapeHtml(script.id)}" role="listitem">
          <a href="script-detail.html?id=${CV.escapeHtml(script.id)}" style="flex:1;display:flex;flex-direction:column;text-decoration:none;color:inherit">
            <div class="card-browse__thumb">
              <span class="card-browse__filetype">${CV.escapeHtml((script.file_type || 'PDF').toUpperCase())}</span>
              <button type="button" class="card-browse__bookmark is-active" data-script-id="${CV.escapeHtml(script.id)}" aria-label="Remove bookmark" title="Remove bookmark">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2z"/></svg>
              </button>
            </div>
            <div class="card-browse__body">
              <h3 class="card-browse__title">${CV.escapeHtml(script.title)}</h3>
              ${composer ? `<p class="card-browse__composer">${composer.slice(4)}</p>` : ''}
              <div class="card-browse__uploader">
                <span class="card-browse__avatar">
                  ${profile.avatar_url ? `<img src="${CV.escapeHtml(profile.avatar_url)}" alt="">` : (profile.username ? CV.escapeHtml(String(profile.username).charAt(0).toUpperCase()) : '?')}
                </span>
                <span>${CV.escapeHtml(profile.username || 'Unknown')}</span>
              </div>
              <div class="card-browse__tags">
                ${script.voice_type ? CV.renderBadge(script.voice_type) : ''}
                ${script.genre ? CV.renderBadge(script.genre) : ''}
                ${occasion ? CV.renderBadge(occasion) : ''}
              </div>
              <div class="card-browse__stats">
                <span>${CV.formatNumber(script.downloads ?? 0)} downloads</span>
                <span>${CV.formatDate(script.created_at)}</span>
              </div>
            </div>
          </a>
        </div>
      `;
    }).join('');
    bookmarksGrid.querySelectorAll('.card-browse__bookmark').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          await CV.api.users.removeBookmark(btn.dataset.scriptId);
          state.bookmarks = state.bookmarks.filter((b) => b.script?.id !== btn.dataset.scriptId);
          renderBookmarks();
          CV.showToast('success', 'Removed', 'Bookmark removed.', 2500);
        } catch (err) {
          CV.showToast('error', 'Failed', err.message || 'Could not remove bookmark.', 4000);
        }
      });
    });
  }

  function renderDownloads() {
    if (!downloadsList) return;
    if (state.downloads.length === 0) {
      downloadsList.innerHTML = `
        <div class="dashboard-empty">
          <span class="dashboard-empty__icon" aria-hidden="true">↓</span>
          <h2 class="dashboard-empty__title">No downloads yet</h2>
          <p class="dashboard-empty__desc">Scripts you download will appear here.</p>
          <a href="browse.html" class="btn btn-secondary">Browse Scripts</a>
        </div>
      `;
      return;
    }
    downloadsList.innerHTML = state.downloads.map((d) => {
      const script = d.script;
      if (!script) return '';
      return `
        <div class="dashboard-download-item" role="listitem">
          <div class="dashboard-download-item__info">
            <div class="dashboard-download-item__title">${CV.escapeHtml(script.title)}</div>
            <div class="dashboard-download-item__date">${CV.formatDate(d.downloaded_at)}</div>
          </div>
          <button type="button" class="btn btn-secondary btn--sm" data-script-id="${CV.escapeHtml(script.id)}" aria-label="Download again">Download again</button>
        </div>
      `;
    }).join('');
    downloadsList.querySelectorAll('button[data-script-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.scriptId;
        try {
          if (CV.downloadScript) {
            await CV.downloadScript(id);
          } else {
            const url = await CV.api.scripts.download(id);
            if (url) window.open(url, '_blank', 'noopener');
          }
          CV.showToast('success', 'Download', 'Download started.', 2000);
        } catch (err) {
          CV.showToast('error', 'Download failed', err.message || 'Could not download.', 4000);
        }
      });
    });
  }

  function populateProfileForm() {
    const p = state.profile || CV.getUser();
    if (!p || !profileForm) return;
    document.getElementById('profile-full-name').value = p.full_name || '';
    document.getElementById('profile-username').value = p.username || '';
    document.getElementById('profile-bio').value = p.bio || '';
    document.getElementById('profile-avatar-url').value = p.avatar_url || '';
  }

  profileForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('profile-save-btn');
    btn?.classList.add('is-loading');
    btn?.setAttribute('aria-disabled', 'true');
    const formData = new FormData(profileForm);
    const payload = {
      full_name: formData.get('full_name')?.trim() || undefined,
      username: formData.get('username')?.trim()?.toLowerCase() || undefined,
      bio: formData.get('bio')?.trim() || undefined,
      avatar_url: formData.get('avatar_url')?.trim() || undefined,
    };
    if (!payload.full_name || !payload.username) {
      CV.showToast('error', 'Invalid', 'Full name and username are required.', 4000);
      btn?.classList.remove('is-loading');
      btn?.removeAttribute('aria-disabled');
      return;
    }
    try {
      const res = await CV.api.auth.updateProfile(payload);
      state.profile = res;
      CV.setSession?.({ access_token: CV.getToken() }, state.profile);
      renderSidebarProfile();
      CV.showToast('success', 'Saved', 'Profile updated.', 2500);
    } catch (err) {
      CV.showToast('error', 'Save failed', err.message || 'Could not save profile.', 4000);
    } finally {
      btn?.classList.remove('is-loading');
      btn?.removeAttribute('aria-disabled');
    }
  });

  passwordForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const current = document.getElementById('password-current').value;
    const newPass = document.getElementById('password-new').value;
    if (!current || !newPass) {
      CV.showToast('error', 'Invalid', 'Both fields are required.', 4000);
      return;
    }
    const btn = document.getElementById('password-save-btn');
    btn?.classList.add('is-loading');
    btn?.setAttribute('aria-disabled', 'true');
    try {
      await CV.api.auth.changePassword({ current_password: current, new_password: newPass });
      passwordForm.reset();
      CV.showToast('success', 'Password updated', 'Your password has been changed.', 2500);
    } catch (err) {
      CV.showToast('error', 'Failed', err.message || 'Could not change password.', 4000);
    } finally {
      btn?.classList.remove('is-loading');
      btn?.removeAttribute('aria-disabled');
    }
  });

  avatarWrap?.addEventListener('click', () => avatarInput?.click());
  avatarInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) {
      CV.showToast('error', 'Invalid', 'Please select an image (JPEG, PNG, or WebP).', 4000);
      avatarInput.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result;
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return;
      try {
        const res = await CV.api.auth.uploadAvatar(dataUrl);
        const url = res?.avatar_url;
        if (url && state.profile) {
          state.profile.avatar_url = url;
          CV.setSession?.({ access_token: CV.getToken() }, state.profile);
        }
        renderSidebarProfile();
        CV.showToast('success', 'Avatar updated', 'Your profile picture has been updated.', 2500);
      } catch (err) {
        CV.showToast('error', 'Upload failed', err.message || 'Could not upload avatar.', 4000);
      }
      avatarInput.value = '';
    };
    reader.readAsDataURL(file);
  });

  const confirmInput = document.getElementById('modal-delete-account-confirm');
  const confirmBtn = document.getElementById('modal-delete-account-confirm-btn');

  confirmInput?.addEventListener('input', () => {
    const password = document.getElementById('modal-delete-account-password')?.value?.trim();
    confirmBtn.disabled = confirmInput.value.trim() !== 'DELETE' || !password;
  });

  document.getElementById('btn-delete-account')?.addEventListener('click', () => {
    confirmInput.value = '';
    const pwdEl = document.getElementById('modal-delete-account-password');
    if (pwdEl) pwdEl.value = '';
    confirmBtn.disabled = true;
    modalDeleteAccount?.classList.add('is-open');
    modalDeleteAccount?.setAttribute('aria-hidden', 'false');
  });

  document.getElementById('modal-delete-account-close')?.addEventListener('click', closeDeleteAccountModal);
  document.getElementById('modal-delete-account-cancel')?.addEventListener('click', closeDeleteAccountModal);

  function closeDeleteAccountModal() {
    modalDeleteAccount?.classList.remove('is-open');
    modalDeleteAccount?.setAttribute('aria-hidden', 'true');
  }

  confirmBtn?.addEventListener('click', async () => {
    if (confirmBtn.disabled) return;
    const password = document.getElementById('modal-delete-account-password')?.value;
    if (!password) {
      CV.showToast('error', 'Required', 'Enter your password to confirm deletion.', 4000);
      return;
    }
    confirmBtn.classList.add('is-loading');
    confirmBtn.setAttribute('aria-disabled', 'true');
    try {
      await CV.api.auth.deleteAccount({ password });
      CV.clearToken();
      CV.showToast('success', 'Account deleted', 'Your account has been permanently removed.', 3000);
      setTimeout(() => { window.location.href = 'browse.html'; }, 1500);
    } catch (err) {
      CV.showToast('error', 'Failed', err.message || 'Could not delete account.', 4000);
      confirmBtn.classList.remove('is-loading');
      confirmBtn.removeAttribute('aria-disabled');
    }
  });

  modalDeleteAccount?.addEventListener('click', (e) => { if (e.target === modalDeleteAccount) closeDeleteAccountModal(); });

  // ─── 2FA ──────────────────────────────────────────────────────────────────────
  let _twofaPlainSecret = null;

  async function load2FAStatus() {
    try {
      const me = await CV.api.auth.getMe();
      const enabled = !!me?.is_2fa_enabled;
      const badge   = document.getElementById('twofa-badge');
      const desc    = document.getElementById('twofa-desc');
      const setupBtn   = document.getElementById('btn-setup-2fa');
      const disableBtn = document.getElementById('btn-disable-2fa');
      if (badge) {
        badge.textContent = enabled ? 'Enabled' : 'Disabled';
        badge.classList.toggle('twofa-status__badge--enabled',  enabled);
        badge.classList.toggle('twofa-status__badge--disabled', !enabled);
      }
      if (desc) desc.textContent = enabled
        ? 'Your account is protected with two-factor authentication.'
        : 'Add an extra layer of security by requiring a one-time code when you sign in.';
      if (setupBtn)   setupBtn.style.display   = enabled ? 'none' : '';
      if (disableBtn) disableBtn.style.display = enabled ? ''     : 'none';
    } catch { /* silent */ }
  }

  function open2FASetupModal() {
    const modal = document.getElementById('modal-2fa-setup');
    document.getElementById('twofa-step1').style.display       = '';
    document.getElementById('twofa-step2').style.display       = 'none';
    document.getElementById('twofa-step1-footer').style.display = '';
    document.getElementById('twofa-step2-footer').style.display = 'none';
    document.getElementById('twofa-verify-code').value         = '';
    modal?.classList.add('is-open');
    modal?.setAttribute('aria-hidden', 'false');
  }

  function close2FASetupModal() {
    document.getElementById('modal-2fa-setup')?.classList.remove('is-open');
    document.getElementById('modal-2fa-setup')?.setAttribute('aria-hidden', 'true');
    _twofaPlainSecret = null;
  }

  document.getElementById('btn-setup-2fa')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-setup-2fa');
    btn.classList.add('is-loading');
    try {
      const data = await CV.api.twoFA.setup();
      _twofaPlainSecret = data.secret;
      document.getElementById('twofa-qr-img').src            = data.qr_code;
      document.getElementById('twofa-secret-display').textContent = data.secret;
      open2FASetupModal();
    } catch (err) {
      CV.showToast('error', 'Error', err.message || 'Could not start 2FA setup.', 4000);
    } finally {
      btn.classList.remove('is-loading');
    }
  });

  document.getElementById('btn-2fa-continue')?.addEventListener('click', () => {
    document.getElementById('twofa-step1').style.display        = 'none';
    document.getElementById('twofa-step2').style.display        = '';
    document.getElementById('twofa-step1-footer').style.display = 'none';
    document.getElementById('twofa-step2-footer').style.display = '';
    document.getElementById('twofa-verify-code')?.focus();
  });

  document.getElementById('btn-2fa-back')?.addEventListener('click', () => {
    document.getElementById('twofa-step1').style.display        = '';
    document.getElementById('twofa-step2').style.display        = 'none';
    document.getElementById('twofa-step1-footer').style.display = '';
    document.getElementById('twofa-step2-footer').style.display = 'none';
  });

  document.getElementById('modal-2fa-close')?.addEventListener('click', close2FASetupModal);
  document.getElementById('modal-2fa-cancel-step1')?.addEventListener('click', close2FASetupModal);
  document.getElementById('modal-2fa-setup')?.addEventListener('click', (e) => {
    if (e.target === document.getElementById('modal-2fa-setup')) close2FASetupModal();
  });

  document.getElementById('btn-2fa-enable')?.addEventListener('click', async () => {
    const code = document.getElementById('twofa-verify-code')?.value?.trim();
    if (!code || code.length !== 6) {
      CV.showToast('error', 'Invalid', 'Enter the 6-digit code from your authenticator app.', 4000);
      return;
    }
    const btn = document.getElementById('btn-2fa-enable');
    btn.classList.add('is-loading');
    try {
      const data = await CV.api.twoFA.enable(_twofaPlainSecret, code);
      close2FASetupModal();
      const codesEl = document.getElementById('twofa-backup-codes');
      if (codesEl && data?.backup_codes?.length) {
        window._cvBackupCodes = data.backup_codes;
        codesEl.innerHTML = data.backup_codes
          .map((c) => `<code style="background:var(--dark3);padding:4px 8px;border-radius:4px;">${CV.escapeHtml(c)}</code>`)
          .join('');
      }
      const backupModal = document.getElementById('modal-2fa-backup');
      backupModal?.classList.add('is-open');
      backupModal?.setAttribute('aria-hidden', 'false');
      await load2FAStatus();
      CV.showToast('success', '2FA Enabled', 'Two-factor authentication is now active.', 4000);
    } catch (err) {
      CV.showToast('error', 'Failed', err.message || 'Invalid code. Try again.', 4000);
    } finally {
      btn.classList.remove('is-loading');
    }
  });

  function closeBackupModal() {
    document.getElementById('modal-2fa-backup')?.classList.remove('is-open');
    document.getElementById('modal-2fa-backup')?.setAttribute('aria-hidden', 'true');
    window._cvBackupCodes = null;
  }
  document.getElementById('modal-2fa-backup-done')?.addEventListener('click', closeBackupModal);
  document.getElementById('modal-2fa-backup-close')?.addEventListener('click', closeBackupModal);

  document.getElementById('btn-copy-backup-codes')?.addEventListener('click', async () => {
    const codes = window._cvBackupCodes;
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      CV.showToast('success', 'Copied', 'Backup codes copied to clipboard.', 3000);
    } catch {
      CV.showToast('error', 'Error', 'Could not copy. Please select and copy manually.', 3000);
    }
  });

  function open2FADisableModal() {
    const inp = document.getElementById('twofa-disable-code');
    if (inp) inp.value = '';
    const modal = document.getElementById('modal-2fa-disable');
    modal?.classList.add('is-open');
    modal?.setAttribute('aria-hidden', 'false');
  }

  function close2FADisableModal() {
    document.getElementById('modal-2fa-disable')?.classList.remove('is-open');
    document.getElementById('modal-2fa-disable')?.setAttribute('aria-hidden', 'true');
  }

  document.getElementById('btn-disable-2fa')?.addEventListener('click', open2FADisableModal);
  document.getElementById('modal-2fa-disable-close')?.addEventListener('click', close2FADisableModal);
  document.getElementById('modal-2fa-disable-cancel')?.addEventListener('click', close2FADisableModal);
  document.getElementById('modal-2fa-disable')?.addEventListener('click', (e) => {
    if (e.target === document.getElementById('modal-2fa-disable')) close2FADisableModal();
  });

  document.getElementById('btn-2fa-disable-confirm')?.addEventListener('click', async () => {
    const code = document.getElementById('twofa-disable-code')?.value?.trim();
    if (!code) {
      CV.showToast('error', 'Required', 'Enter your authenticator or backup code.', 4000);
      return;
    }
    const btn = document.getElementById('btn-2fa-disable-confirm');
    btn.classList.add('is-loading');
    try {
      await CV.api.twoFA.disable(code);
      close2FADisableModal();
      CV.showToast('success', '2FA Disabled', 'Two-factor authentication has been turned off.', 4000);
      await load2FAStatus();
    } catch (err) {
      CV.showToast('error', 'Failed', err.message || 'Invalid code. Try again.', 4000);
    } finally {
      btn.classList.remove('is-loading');
    }
  });

  // Load 2FA status the first time the profile tab is opened
  document.querySelector('[data-tab="profile"]')?.addEventListener('click', load2FAStatus, { once: true });

  CV.initMobileMenu('#nav-toggle', '#nav-drawer');
  fetchDashboardData();
})(window.CV);
