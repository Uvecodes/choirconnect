/* =============================================================================
   upload.js — ChoirVault Script Upload Module
   Handles drag-and-drop, validation, FormData build, and XHR upload with progress.
   Requires: utils.js, auth.js
   Call CV.protectPage() at top of upload page before any other logic.
   ============================================================================= */

'use strict';

(function (CV) {
  if (!CV) {
    console.error('[upload.js] window.CV not found. Load utils.js first.');
    return;
  }

  const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB
  const ACCEPT_TYPES = '.pdf,.doc,.docx';
  const ACCEPT_MIME = ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
  const VOICE_TYPES = ['SATB', 'SSA', 'TTB', 'SSAA', 'Unison', 'Other'];
  const GENRES = ['Gospel', 'Classical', 'Contemporary', 'Hymn', 'Afrobeats', 'Other'];
  const OCCASIONS = ['Christmas', 'Easter', 'General', 'Funeral', 'Wedding', 'Other'];
  const LANGUAGES = ['English', 'Latin', 'French', 'Spanish', 'Igbo', 'Yoruba', 'Zulu', 'German', 'Italian', 'Portuguese', 'Hebrew', 'Other'];
  const DESC_MAX = 500;

  /**
   * Build FormData from form state and file.
   * @param {HTMLFormElement|object} formOrState - Form element or { file, title, composer, arranger, voice_type, genre, occasion, language, description }
   * @returns {FormData}
   */
  CV.buildFormData = function (formOrState) {
    const fd = new FormData();
    let file, title, composer, arranger, voice_type, genre, occasion, language, description;

    if (formOrState instanceof HTMLFormElement) {
      const f = formOrState;
      file = f.querySelector('input[type="file"]')?.files?.[0];
      title = f.querySelector('[name="title"]')?.value?.trim() ?? '';
      composer = f.querySelector('[name="composer"]')?.value?.trim() ?? '';
      arranger = f.querySelector('[name="arranger"]')?.value?.trim() ?? '';
      voice_type = f.querySelector('[name="voice_type"]')?.value ?? '';
      genre = f.querySelector('[name="genre"]')?.value ?? '';
      occasion = f.querySelector('[name="occasion"]')?.value ?? '';
      language = f.querySelector('[name="language"]')?.value || 'English';
      description = f.querySelector('[name="description"]')?.value?.trim() ?? '';
    } else {
      ({ file, title, composer, arranger, voice_type, genre, occasion, language, description } = formOrState);
    }

    if (file) fd.append('file', file);
    fd.append('title', title);
    if (composer) fd.append('composer', composer);
    if (arranger) fd.append('arranger', arranger);
    fd.append('voice_type', voice_type);
    fd.append('genre', genre);
    fd.append('occasion', occasion);
    fd.append('language', language || 'English');
    if (description) fd.append('description', description);

    return fd;
  };

  /**
   * Validate file (type, size) and required fields.
   * @param {FormData|object} formDataOrState
   * @returns {{ valid: boolean, errors: string[] }}
   */
  CV.validateUpload = function (formDataOrState) {
    const errors = [];
    let file, title, voice_type, genre, occasion;

    if (formDataOrState instanceof FormData) {
      file = formDataOrState.get('file');
      title = formDataOrState.get('title')?.toString?.()?.trim() ?? '';
      voice_type = formDataOrState.get('voice_type')?.toString?.() ?? '';
      genre = formDataOrState.get('genre')?.toString?.() ?? '';
      occasion = formDataOrState.get('occasion')?.toString?.() ?? '';
    } else {
      ({ file, title, voice_type, genre, occasion } = formDataOrState);
    }

    if (!file || (file instanceof File && file.size === 0)) {
      errors.push('Please select a PDF or DOCX file.');
    } else if (file instanceof File) {
      const ext = (file.name || '').toLowerCase().split('.').pop();
      if (!['pdf', 'doc', 'docx'].includes(ext)) {
        errors.push('Only PDF, DOC, and DOCX files are allowed.');
      } else if (file.size > MAX_FILE_SIZE) {
        errors.push(`File must be under ${MAX_FILE_SIZE / (1024 * 1024)} MB.`);
      }
    }

    if (!title || title.length === 0) errors.push('Title is required.');
    if (!voice_type) errors.push('Voice type is required.');
    if (!genre) errors.push('Genre is required.');
    if (!occasion) errors.push('Occasion is required.');

    return { valid: errors.length === 0, errors };
  };

  /**
   * Upload script via XHR for progress events.
   * @param {FormData} formData
   * @param {object} opts - { onProgress: (percent) => void }
   * @returns {Promise<{ id: string, ... }>} - The created script
   */
  CV.uploadScript = function (formData, opts = {}) {
    if (CV.api?.scripts?.upload) {
      const onProgress = typeof opts.onProgress === 'function'
        ? (p) => opts.onProgress(p.percent != null ? Math.round(p.percent) : 0)
        : undefined;
      return CV.api.scripts.upload(formData, onProgress);
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const base = CV.apiBase || 'http://localhost:5000';
      const url = `${base}/api/scripts/upload`;
      const token = CV.getToken();

      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable && typeof opts.onProgress === 'function') {
          opts.onProgress(Math.round((e.loaded / e.total) * 100));
        }
      });

      xhr.addEventListener('load', () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText);
            resolve(data.data ?? data);
          } catch (err) {
            reject(new Error('Invalid response from server.'));
          }
        } else {
          try {
            const err = JSON.parse(xhr.responseText);
            reject(new Error(err.message || `Upload failed (${xhr.status})`));
          } catch {
            reject(new Error(`Upload failed (${xhr.status})`));
          }
        }
      });

      xhr.addEventListener('error', () => reject(new Error('Network error. Please try again.')));
      xhr.addEventListener('abort', () => reject(new Error('Upload cancelled.')));

      xhr.open('POST', url);
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.send(formData);
    });
  };

  CV.UPLOAD = {
    MAX_FILE_SIZE,
    ACCEPT_TYPES,
    ACCEPT_MIME,
    VOICE_TYPES,
    GENRES,
    OCCASIONS,
    LANGUAGES,
    DESC_MAX,
  };

})(window.CV);
