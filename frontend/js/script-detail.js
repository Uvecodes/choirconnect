/* =============================================================================
   script-detail.js — ChoirVault Script Detail Page
   Fetches script, download, bookmark, share, PDF preview, related scripts.
   Requires: utils.js, auth.js
   Page is public; download requires authentication.
   ============================================================================= */

'use strict';

(function (CV) {
  if (!CV) {
    console.error('[script-detail.js] window.CV not found. Load utils.js first.');
    return;
  }

  const PDFJS_CDN = 'https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.min.js';
  const PDFJS_WORKER = 'https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.mjs';

  /**
   * Get script ID from URL ?id= param.
   * @returns {string|null}
   */
  CV.getScriptIdFromUrl = function () {
    const p = new URLSearchParams(window.location.search);
    return p.get('id') || null;
  };

  /**
   * Fetch script by ID.
   * @param {string} id
   * @returns {Promise<object>}
   */
  CV.fetchScript = async function (id) {
    return CV.api.scripts.getById(id);
  };

  /**
   * Initiate download (requires auth). POST to log, then open file_url.
   * @param {string} id
   * @returns {Promise<void>}
   */
  CV.downloadScript = async function (id) {
    const url = await CV.api.scripts.download(id);
    if (url) window.open(url, '_blank', 'noopener');
  };

  /**
   * Toggle bookmark for script.
   * @param {string} scriptId
   * @param {boolean} isBookmarked
   * @returns {Promise<boolean>} new bookmarked state
   */
  CV.toggleBookmark = async function (scriptId, isBookmarked) {
    if (isBookmarked) {
      await CV.api.users.removeBookmark(scriptId);
      return false;
    } else {
      await CV.api.users.addBookmark(scriptId);
      return true;
    }
  };

  /**
   * Copy current page URL to clipboard, show toast.
   */
  CV.handleShare = async function () {
    try {
      await navigator.clipboard.writeText(window.location.href);
      CV.showToast('success', 'Link copied!', 'Share link copied to clipboard.', 2500);
    } catch (err) {
      CV.showToast('error', 'Copy failed', 'Could not copy link.', 3000);
    }
  };

  /**
   * Fetch "More by username" — scripts from same uploader.
   * @param {string} username
   * @param {string} excludeId - script ID to exclude
   * @returns {Promise<{ scripts: object[], total: number }>}
   */
  CV.fetchMoreByUser = async function (username, excludeId) {
    const res = await CV.api.users.getProfile(username, { limit: 5 });
    const scripts = (res?.scripts ?? []).filter((s) => s.id !== excludeId).slice(0, 4);
    const total = res?.total ?? 0;
    return { scripts, total };
  };

  /**
   * Fetch related scripts via the dedicated /related endpoint.
   * Falls back to genre+voice_type search if needed.
   * @param {string} scriptId
   * @param {string} genre
   * @param {string} voiceType
   * @param {string} excludeId
   * @returns {Promise<object[]>}
   */
  CV.fetchSimilarScripts = async function (genre, voiceType, excludeId) {
    try {
      const data = await CV.api.scripts.getRelated(excludeId);
      return data?.scripts ?? [];
    } catch {
      // fallback: manual filter if backend endpoint unavailable
      const data = await CV.api.scripts.getAll({
        limit: 10, sort: 'newest',
        genre:      genre      || undefined,
        voice_type: voiceType  || undefined,
      });
      return (data?.scripts ?? []).filter((s) => s.id !== excludeId).slice(0, 6);
    }
  };

  /**
   * Render first page of PDF to canvas.
   * @param {string} pdfUrl
   * @param {HTMLCanvasElement} canvas
   * @param {object} opts - { scale }
   */
  CV.renderPdfFirstPage = async function (pdfUrl, canvas, opts = {}) {
    const scale = opts.scale ?? 1.5;

    if (typeof pdfjsLib === 'undefined') {
      console.warn('[script-detail] PDF.js not loaded');
      return;
    }

    const pdf = await pdfjsLib.getDocument({ url: pdfUrl }).promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
  };

  CV.SCRIPT_DETAIL = { PDFJS_CDN, PDFJS_WORKER };

  // ===========================================================================
  // RATINGS WIDGET
  // ===========================================================================

  /**
   * Initialise the star rating widget for a script.
   * @param {string} scriptId
   */
  CV.initRating = async function (scriptId) {
    const starsEl   = document.getElementById('rating-stars');
    const summaryEl = document.getElementById('rating-summary');
    if (!starsEl) return;

    let ratingData = { avg: null, count: 0, userScore: null };

    // Fetch aggregate (+ caller's own score if logged in)
    try {
      ratingData = await CV.api.scripts.getRating(scriptId);
    } catch (e) {
      // Non-fatal — widget still renders, just shows 0 ratings
    }

    function renderStars(filled, hovered) {
      starsEl.innerHTML = '';
      for (let i = 1; i <= 5; i++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'star-btn';
        btn.setAttribute('aria-label', `Rate ${i} star${i > 1 ? 's' : ''}`);
        btn.textContent = '★';

        if (hovered !== null) {
          if (i <= hovered) btn.classList.add('is-hovered');
        } else {
          if (filled && i <= filled) btn.classList.add('is-filled');
        }

        // Hover effects
        btn.addEventListener('mouseenter', () => renderStars(filled, i));
        btn.addEventListener('mouseleave', () => renderStars(filled, null));

        btn.addEventListener('click', async () => {
          if (!CV.isAuthenticated()) {
            CV.showToast('info', 'Sign in required', 'Please sign in to rate scripts.', 3000);
            return;
          }

          try {
            let updated;
            if (ratingData.userScore === i) {
              // Toggle off — remove rating
              await CV.api.scripts.deleteRating(scriptId);
              updated = { avg: null, count: Math.max(0, ratingData.count - 1), userScore: null };
              if (updated.count > 0) {
                // Re-fetch accurate avg after deletion
                const fresh = await CV.api.scripts.getRating(scriptId);
                updated.avg = fresh.avg;
                updated.count = fresh.count;
              }
            } else {
              updated = await CV.api.scripts.setRating(scriptId, i);
            }
            ratingData = updated;
            renderStars(ratingData.userScore, null);
            renderSummary();
          } catch (err) {
            CV.showToast('error', 'Rating failed', err.message || 'Could not save rating.', 3000);
          }
        });

        starsEl.appendChild(btn);
      }
    }

    function renderSummary() {
      if (!summaryEl) return;
      if (!ratingData.count) {
        summaryEl.textContent = 'No ratings yet — be the first!';
        return;
      }
      const avg = ratingData.avg !== null ? ratingData.avg.toFixed(1) : '—';
      summaryEl.textContent = `${avg} / 5 · ${ratingData.count} rating${ratingData.count !== 1 ? 's' : ''}`;
    }

    renderStars(ratingData.userScore, null);
    renderSummary();
  };

  // ===========================================================================
  // COMMENTS SECTION
  // ===========================================================================

  /**
   * Initialise the comments section for a script.
   * @param {string} scriptId
   */
  CV.initComments = async function (scriptId) {
    const listEl       = document.getElementById('comment-list');
    const countEl      = document.getElementById('comment-count');
    const formEl       = document.getElementById('comment-form');
    const loginEl      = document.getElementById('comment-login-prompt');
    const textareaEl   = document.getElementById('comment-body');
    const charEl       = document.getElementById('comment-char');
    const submitBtn    = document.getElementById('comment-submit');
    const moreWrapEl   = document.getElementById('comment-more');
    const loadMoreBtn  = document.getElementById('comment-load-more');
    const formAvatarEl = document.getElementById('form-avatar');

    if (!listEl) return;

    const isAuth = CV.isAuthenticated();
    const user   = CV.getUser();

    // Show form or login prompt
    if (isAuth && formEl) {
      formEl.style.display = 'flex';
      // Populate avatar with user's initial
      if (formAvatarEl && user) {
        const initial = (user.user_metadata?.username || user.email || 'U')[0].toUpperCase();
        formAvatarEl.textContent = initial;
      }
    } else if (loginEl) {
      loginEl.style.display = 'block';
    }

    // Char counter
    if (textareaEl && charEl) {
      textareaEl.addEventListener('input', () => {
        const len = textareaEl.value.length;
        charEl.textContent = `${len} / 1000`;
        charEl.classList.toggle('is-over', len > 1000);
      });
    }

    // Pagination state
    let currentPage = 1;
    let totalPages  = 1;
    let totalCount  = 0;

    // Render a single comment item
    function renderComment(c) {
      const initial = (c.user?.username || 'U')[0].toUpperCase();
      const div = document.createElement('div');
      div.className = 'sd-comment';
      div.id = `comment-${c.id}`;

      const isOwn = isAuth && user && (user.user_metadata?.username === c.user?.username);

      div.innerHTML = `
        <div class="sd-comment__avatar">
          ${c.user?.avatar_url
            ? `<img src="${CV.escapeHtml(c.user.avatar_url)}" alt="${CV.escapeHtml(c.user.username)}" loading="lazy">`
            : CV.escapeHtml(initial)
          }
        </div>
        <div class="sd-comment__body">
          <div class="sd-comment__header">
            <a href="../pages/profile.html?u=${encodeURIComponent(c.user?.username || '')}"
               class="sd-comment__author">${CV.escapeHtml(c.user?.username || 'Unknown')}</a>
            <span class="sd-comment__date">${CV.formatRelativeDate ? CV.formatRelativeDate(c.created_at) : new Date(c.created_at).toLocaleDateString()}</span>
            ${isOwn ? `<button class="sd-comment__delete" data-id="${c.id}" aria-label="Delete comment" title="Delete">×</button>` : ''}
          </div>
          <p class="sd-comment__text">${CV.escapeHtml(c.body)}</p>
        </div>
      `;

      // Delete handler
      if (isOwn) {
        div.querySelector('.sd-comment__delete').addEventListener('click', async () => {
          try {
            await CV.api.scripts.deleteComment(scriptId, c.id);
            div.remove();
            totalCount = Math.max(0, totalCount - 1);
            if (countEl) countEl.textContent = totalCount ? `(${totalCount})` : '';
            if (!listEl.querySelector('.sd-comment') && totalCount === 0) {
              listEl.innerHTML = '<p class="sd-comment-empty">No comments yet. Be the first to share your thoughts!</p>';
            }
          } catch (err) {
            CV.showToast('error', 'Delete failed', err.message || 'Could not delete comment.', 3000);
          }
        });
      }

      return div;
    }

    // Fetch and render comments (append mode for load-more)
    async function loadComments(page = 1, append = false) {
      try {
        const res = await CV.api.scripts.getComments(scriptId, page);
        totalCount = res.total ?? 0;
        totalPages = res.pages ?? 1;
        currentPage = res.page ?? page;

        if (!append) listEl.innerHTML = '';

        if (res.comments.length === 0 && !append) {
          listEl.innerHTML = '<p class="sd-comment-empty">No comments yet. Be the first to share your thoughts!</p>';
        } else {
          res.comments.forEach((c) => listEl.appendChild(renderComment(c)));
        }

        // Update count badge
        if (countEl) countEl.textContent = totalCount ? `(${totalCount})` : '';

        // Show/hide load-more
        if (moreWrapEl) {
          moreWrapEl.classList.toggle('hidden', currentPage >= totalPages);
        }
      } catch (err) {
        listEl.innerHTML = '<p class="sd-comment-empty" style="color:var(--red)">Could not load comments.</p>';
      }
    }

    // Initial load
    await loadComments(1, false);

    // Load more
    if (loadMoreBtn) {
      loadMoreBtn.addEventListener('click', async () => {
        loadMoreBtn.disabled = true;
        await loadComments(currentPage + 1, true);
        loadMoreBtn.disabled = false;
      });
    }

    // Submit comment
    if (formEl && textareaEl && submitBtn) {
      formEl.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = textareaEl.value.trim();
        if (!body) return;

        submitBtn.disabled = true;
        submitBtn.classList.add('is-loading');

        try {
          const res = await CV.api.scripts.addComment(scriptId, body);
          const newComment = res.comment;

          // Prepend to list (remove empty state if present)
          const emptyEl = listEl.querySelector('.sd-comment-empty');
          if (emptyEl) emptyEl.remove();
          listEl.insertBefore(renderComment(newComment), listEl.firstChild);

          totalCount += 1;
          if (countEl) countEl.textContent = `(${totalCount})`;

          textareaEl.value = '';
          if (charEl) charEl.textContent = '0 / 1000';
        } catch (err) {
          CV.showToast('error', 'Post failed', err.message || 'Could not post comment.', 3000);
        } finally {
          submitBtn.disabled = false;
          submitBtn.classList.remove('is-loading');
        }
      });
    }
  };

  // ===========================================================================
  // REVIEWS SECTION
  // ===========================================================================

  /**
   * Initialise the written reviews section for a script.
   * @param {string} scriptId
   */
  CV.initReviews = async function (scriptId) {
    const sectionEl   = document.getElementById('sd-reviews');
    const listEl      = document.getElementById('review-list');
    const countEl     = document.getElementById('review-count');
    const formEl      = document.getElementById('review-form');
    const loginEl     = document.getElementById('review-login-prompt');
    const submitBtn   = document.getElementById('review-submit');
    const moreWrapEl  = document.getElementById('review-more');
    const loadMoreBtn = document.getElementById('review-load-more');

    if (!sectionEl || !listEl) return;

    const isAuth = CV.isAuthenticated();
    const user   = CV.getUser();

    let currentPage = 1;
    let totalPages  = 1;
    let totalCount  = 0;
    let userReviewId = null; // track if current user has reviewed

    // Star picker state
    let pickedScore = 0;

    function renderStarPicker(selected) {
      const picker = document.getElementById('review-star-picker');
      if (!picker) return;
      picker.innerHTML = '';
      for (let i = 1; i <= 5; i++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `review-star${i <= selected ? ' is-filled' : ''}`;
        btn.textContent = '★';
        btn.setAttribute('aria-label', `Rate ${i} star${i > 1 ? 's' : ''}`);
        btn.addEventListener('mouseenter', () => renderStarPicker(i));
        btn.addEventListener('mouseleave', () => renderStarPicker(pickedScore));
        btn.addEventListener('click', () => { pickedScore = i; renderStarPicker(i); });
        picker.appendChild(btn);
      }
    }

    function renderReview(r) {
      const p = r.profiles ?? {};
      const username = p.username || 'Unknown';
      const initial  = username[0].toUpperCase();
      const isOwn    = isAuth && user && (user.user_metadata?.username === username);
      const stars    = '★'.repeat(r.score) + '☆'.repeat(5 - r.score);

      const div = document.createElement('div');
      div.className = 'sd-review';
      div.id = `review-${r.id}`;
      div.innerHTML = `
        <div class="sd-review__header">
          <div class="sd-review__avatar">
            ${p.avatar_url
              ? `<img src="${CV.escapeHtml(p.avatar_url)}" alt="" loading="lazy">`
              : CV.escapeHtml(initial)}
          </div>
          <div class="sd-review__meta">
            <span class="sd-review__author">${CV.escapeHtml(username)}</span>
            <span class="sd-review__stars" aria-label="${r.score} out of 5">${stars}</span>
            <span class="sd-review__date">${CV.formatRelativeDate(r.created_at)}</span>
          </div>
          ${isOwn ? `<button class="sd-review__delete" data-id="${r.id}" aria-label="Delete review">×</button>` : ''}
        </div>
        <p class="sd-review__body">${CV.escapeHtml(r.body)}</p>
      `;

      if (isOwn) {
        div.querySelector('.sd-review__delete').addEventListener('click', async () => {
          try {
            await CV.api.scripts.deleteReview(scriptId, r.id);
            div.remove();
            totalCount = Math.max(0, totalCount - 1);
            if (countEl) countEl.textContent = totalCount ? `(${totalCount})` : '';
            userReviewId = null;
            if (formEl) formEl.style.display = 'flex';
          } catch (err) {
            CV.showToast('error', 'Delete failed', err.message, 3000);
          }
        });
      }
      return div;
    }

    async function loadReviews(page = 1, append = false) {
      try {
        const res = await CV.api.scripts.getReviews(scriptId, page, 10);
        totalCount = res.total ?? 0;
        totalPages = res.pages ?? 1;
        currentPage = res.page ?? page;

        if (!append) listEl.innerHTML = '';

        if (res.reviews.length === 0 && !append) {
          listEl.innerHTML = '<p class="sd-review-empty">No reviews yet. Be the first!</p>';
        } else {
          res.reviews.forEach((r) => {
            listEl.appendChild(renderReview(r));
            // Detect if user already has a review
            if (isAuth && user && (user.user_metadata?.username === (r.profiles?.username))) {
              userReviewId = r.id;
            }
          });
        }

        if (countEl) countEl.textContent = totalCount ? `(${totalCount})` : '';
        if (moreWrapEl) moreWrapEl.classList.toggle('hidden', currentPage >= totalPages);

        // Hide review form if user already reviewed
        if (formEl && userReviewId) formEl.style.display = 'none';
      } catch (err) {
        listEl.innerHTML = '<p class="sd-review-empty" style="color:var(--red)">Could not load reviews.</p>';
      }
    }

    await loadReviews(1, false);

    if (loadMoreBtn) {
      loadMoreBtn.addEventListener('click', async () => {
        loadMoreBtn.disabled = true;
        await loadReviews(currentPage + 1, true);
        loadMoreBtn.disabled = false;
      });
    }

    // Show form or login prompt
    if (isAuth) {
      if (formEl && !userReviewId) {
        formEl.style.display = 'flex';
        renderStarPicker(0);

        formEl.addEventListener('submit', async (e) => {
          e.preventDefault();
          const body = document.getElementById('review-body')?.value.trim();
          if (!pickedScore) { CV.showToast('info', 'Rating required', 'Please select a star rating.', 3000); return; }
          if (!body || body.length < 10) { CV.showToast('info', 'Too short', 'Review must be at least 10 characters.', 3000); return; }

          submitBtn.disabled = true;
          submitBtn.classList.add('is-loading');
          try {
            const res = await CV.api.scripts.upsertReview(scriptId, pickedScore, body);
            const newReview = res.review;
            const emptyEl = listEl.querySelector('.sd-review-empty');
            if (emptyEl) emptyEl.remove();
            listEl.insertBefore(renderReview(newReview), listEl.firstChild);
            totalCount += 1;
            if (countEl) countEl.textContent = `(${totalCount})`;
            formEl.style.display = 'none';
            userReviewId = newReview.id;
            CV.showToast('success', 'Review submitted', 'Thank you for your review!', 3000);
          } catch (err) {
            CV.showToast('error', 'Submit failed', err.message, 4000);
          } finally {
            submitBtn.disabled = false;
            submitBtn.classList.remove('is-loading');
          }
        });
      }
    } else if (loginEl) {
      loginEl.style.display = 'block';
    }
  };

})(window.CV);
