/*!
 * PC Pulses FPS Calculator - interface
 * Version 1.0.0. Vanilla JS, no cookies, no storage, no network calls.
 */
(function () {
	'use strict';

	var root = document.querySelector('[data-pcp-fps]');
	if (!root || !window.PCPFpsEngine) { return; }
	var dataEl = document.getElementById('pcp-fps-data');
	if (!dataEl) { return; }
	var data;
	try { data = JSON.parse(dataEl.textContent); } catch (e) { return; }
	var E = window.PCPFpsEngine;
	var cal = data.calibration;
	var builderUrl = root.getAttribute('data-builder-url') || '/pc-builder-india/';
	var howUrl = root.getAttribute('data-how-url') || '';

	var state = { cpu: null, gpu: null, game: null };

	function $(sel) { return root.querySelector(sel); }
	function esc(s) {
		return String(s).replace(/[&<>"']/g, function (c) {
			return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
		});
	}
	function round(n) { return Math.round(n); }
	var RES_LABEL = { '1080p': '1080p', '1440p': '1440p', '4k': '4K' };

	/* ---------- Accessible combobox (ARIA 1.2 pattern) ---------- */
	function Combo(key, items, describe) {
		var wrap = root.querySelector('[data-combo="' + key + '"]');
		var input = wrap.querySelector('input');
		var list = wrap.querySelector('[role="listbox"]');
		var active = -1;
		var shown = [];

		function render(filter) {
			var q = (filter || '').trim().toLowerCase();
			shown = items.filter(function (it) {
				return !q || it.name.toLowerCase().indexOf(q) !== -1 || (describe(it) || '').toLowerCase().indexOf(q) !== -1;
			});
			list.innerHTML = '';
			if (!shown.length) {
				var none = document.createElement('li');
				none.className = 'pcp-fps-empty';
				none.textContent = 'No match. Try another name.';
				none.setAttribute('aria-disabled', 'true');
				list.appendChild(none);
			}
			shown.forEach(function (it, i) {
				var li = document.createElement('li');
				li.id = 'pcp-fps-' + key + '-opt-' + i;
				li.setAttribute('role', 'option');
				li.setAttribute('aria-selected', state[key] === it ? 'true' : 'false');
				li.innerHTML = '<span class="pcp-fps-opt-name">' + esc(it.name) + '</span>' + (describe(it) ? '<span class="pcp-fps-opt-meta">' + esc(describe(it)) + '</span>' : '');
				li.addEventListener('mousedown', function (ev) { ev.preventDefault(); choose(it); });
				list.appendChild(li);
			});
			active = -1;
			input.removeAttribute('aria-activedescendant');
		}
		function open() { render(input.value === (state[key] && state[key].name) ? '' : input.value); list.hidden = false; input.setAttribute('aria-expanded', 'true'); }
		function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
		function highlight(i) {
			var opts = list.querySelectorAll('[role="option"]');
			if (!opts.length) { return; }
			active = (i + opts.length) % opts.length;
			opts.forEach(function (o, k) { o.classList.toggle('is-active', k === active); });
			input.setAttribute('aria-activedescendant', opts[active].id);
			opts[active].scrollIntoView({ block: 'nearest' });
		}
		function choose(it) {
			state[key] = it;
			input.value = it.name;
			close();
			update();
		}
		input.addEventListener('focus', open);
		input.addEventListener('click', open);
		input.addEventListener('input', function () { render(input.value); list.hidden = false; input.setAttribute('aria-expanded', 'true'); });
		input.addEventListener('blur', function () {
			close();
			if (state[key]) { input.value = state[key].name; }
		});
		input.addEventListener('keydown', function (ev) {
			if (ev.key === 'ArrowDown') { ev.preventDefault(); if (list.hidden) { open(); } highlight(active + 1); }
			else if (ev.key === 'ArrowUp') { ev.preventDefault(); if (list.hidden) { open(); } highlight(active - 1); }
			else if (ev.key === 'Enter') { if (!list.hidden && active >= 0 && shown[active]) { ev.preventDefault(); choose(shown[active]); } }
			else if (ev.key === 'Escape') { if (!list.hidden) { ev.preventDefault(); close(); } else { input.value = ''; } }
			else if (ev.key === 'Tab') { if (!list.hidden && active >= 0 && shown[active]) { choose(shown[active]); } }
		});
		return { set: choose };
	}

	function gpuMeta(g) { return g.vram_gb + ' GB'; }
	function cpuMeta(c) { return c.cores + ' cores / ' + c.threads + ' threads'; }
	function gameMeta(g) {
		var soon = typeof g.cpu_ref_fps_1080p !== 'number' || !g.gpu_ref_fps || typeof g.gpu_ref_fps['4k'] !== 'number';
		return soon ? 'Data coming soon' : String(g.release_year || '');
	}

	/* ---------- Option visibility ---------- */
	function syncOptions() {
		var gpu = state.gpu, game = state.game;
		var upSel = $('#pcp-fps-upscaling');
		var upNote = $('#pcp-fps-upscaling-note');
		var rt = $('#pcp-fps-rt');
		var fg = $('#pcp-fps-fg');
		var fgNote = $('#pcp-fps-fg-note');
		var rtNote = $('#pcp-fps-rt-note');

		if (gpu && game) {
			var name = E.upscalerName(gpu, game);
			Array.prototype.forEach.call(upSel.options, function (o) {
				if (o.value === 'off') { return; }
				o.disabled = !name;
				o.textContent = (name ? name + ' ' : '') + cal.upscaling[o.value].label;
			});
			if (!name) { upSel.value = 'off'; }
			upNote.textContent = name ? 'Uses ' + name + ', the best upscaler your card supports in this game.' : 'This game has no upscaler your card supports.';
			var rtOk = !!(game.supports && game.supports.rt);
			rt.disabled = !rtOk;
			if (!rtOk) { rt.checked = false; }
			rtNote.textContent = rtOk ? '' : 'Not available in this game.';
			var fgOk = E.frameGenAvailable(gpu, game);
			fg.disabled = !fgOk;
			if (!fgOk) { fg.checked = false; }
			fgNote.textContent = fgOk ? (cal.frame_generation[E.frameGenKey(gpu, game)] || {}).label || '' : 'Not supported by this card and game.';
		} else {
			upNote.textContent = '';
			rtNote.textContent = '';
			fgNote.textContent = '';
		}
	}

	/* ---------- Results ---------- */
	var LIMIT_TEXT = {
		gpu: ['GPU-limited', 'Your graphics card is the bottleneck. Lowering the resolution or preset, or turning on upscaling, will raise FPS. A faster CPU won\'t help much here.'],
		cpu: ['CPU-limited', 'Your processor is the bottleneck. Lowering graphics settings won\'t raise FPS much, because the CPU can\'t prepare frames any faster. A faster CPU will.'],
		cap: ['FPS-capped', 'The game itself limits the frame rate, so faster hardware won\'t raise it.'],
		balanced: ['Well balanced', 'Your CPU and GPU are closely matched in this game at these settings.']
	};

	function range(r) {
		var lo = round(r.low), hi = round(r.high);
		return lo === hi ? lo + ' FPS' : lo + '\u2013' + hi + ' FPS';
	}

	function update() {
		syncOptions();
		var out = $('#pcp-fps-result');
		if (!state.cpu || !state.gpu || !state.game) {
			out.innerHTML = '<p class="pcp-fps-hint">Pick a CPU, a graphics card and a game to see your estimate.</p>';
			return;
		}
		var input = {
			cpu: state.cpu, gpu: state.gpu, game: state.game,
			res: $('#pcp-fps-res').value,
			preset: $('#pcp-fps-preset').value,
			upscaling: $('#pcp-fps-upscaling').value,
			rt: $('#pcp-fps-rt').checked,
			frameGen: $('#pcp-fps-fg').checked
		};
		var est = E.estimate(input, data);
		if (!est.ok) {
			out.innerHTML = '<div class="pcp-fps-card"><span class="pcp-fps-badge">Data coming soon</span><p>We don\'t have verified benchmark data for this combination yet, so we won\'t guess. Try another game or part.</p></div>';
			return;
		}
		var m = est.main;
		var lim = LIMIT_TEXT[m.limiter];
		var target = parseInt($('#pcp-fps-target').value, 10);
		var html = '';
		html += '<div class="pcp-fps-card pcp-fps-main">';
		html += '<span class="pcp-fps-badge">Estimate</span>';
		html += '<p class="pcp-fps-label">Average FPS in ' + esc(state.game.name) + ' at ' + RES_LABEL[input.res] + ', ' + esc($('#pcp-fps-preset').selectedOptions[0].textContent) + (m.upscaler ? ', ' + esc(m.upscaler) + ' ' + esc(cal.upscaling[input.upscaling].label) : '') + (m.rtOn ? ', ray tracing on' : '') + '</p>';
		html += '<p class="pcp-fps-big">' + range(m) + '</p>';
		if (target) {
			var meets = m.low >= target;
			var close = !meets && m.high >= target;
			html += '<p class="pcp-fps-target ' + (meets ? 'is-ok' : close ? 'is-close' : 'is-no') + '">' + (meets ? 'Meets' : close ? 'Close to' : 'Below') + ' your ' + target + ' FPS target</p>';
		}
		html += '<h3 class="pcp-fps-h">' + lim[0] + '</h3><p>' + lim[1] + '</p>';
		if (m.vramShort) {
			html += '<p class="pcp-fps-warn">This game can use about ' + m.vramNeed.toFixed(1) + ' GB of video memory at these settings, more than the ' + state.gpu.vram_gb + ' GB on your card. Expect stutter; a lower preset or texture setting helps.</p>';
		}
		if (est.frameGen) {
			html += '<div class="pcp-fps-fg-result"><h3 class="pcp-fps-h">With frame generation</h3><p class="pcp-fps-mid">about ' + round(est.frameGen.fps) + ' FPS shown on screen</p><p>' + esc(est.frameGen.label) + '. Generated frames make motion look smoother but don\'t make the game respond faster. Input feel stays close to the ' + round(m.fps) + ' FPS base.' + (est.frameGen.lowBase ? ' Below about 40 FPS base, frame generation can feel laggy.' : '') + '</p></div>';
		}
		html += '</div>';

		// Resolution comparison.
		html += '<div class="pcp-fps-card"><h3 class="pcp-fps-h">Same game and settings at each resolution</h3><table class="pcp-fps-table"><thead><tr><th scope="col">Resolution</th><th scope="col">Estimated FPS</th><th scope="col">Limited by</th></tr></thead><tbody>';
		est.byRes.forEach(function (r) {
			if (!r) { return; }
			html += '<tr' + (r.res === input.res ? ' class="is-current"' : '') + '><th scope="row">' + RES_LABEL[r.res] + '</th><td>' + range(r) + '</td><td>' + LIMIT_TEXT[r.limiter][0] + '</td></tr>';
		});
		html += '</tbody></table></div>';

		// Upgrade suggestion.
		html += '<div class="pcp-fps-card"><h3 class="pcp-fps-h">What to upgrade</h3>';
		if (est.upgrade) {
			var u = est.upgrade;
			html += '<p>Your ' + (u.part === 'gpu' ? 'graphics card' : 'CPU') + ' holds you back. Moving to the <strong>' + esc(u.item.name) + '</strong> would bring this to about <strong>' + range(u.result) + '</strong>.' + (u.part === 'cpu' ? ' A different CPU can also need a new motherboard and RAM, so check the platform in PC Builder India.' : '') + '</p>';
		} else if (m.limiter === 'cap') {
			html += '<p>Nothing. The game\'s own frame cap is the limit.</p>';
		} else if (m.limiter === 'balanced') {
			html += '<p>Your parts are evenly matched here, so upgrade both together for a big jump, or drop a setting for a quick boost.</p>';
		} else {
			html += '<p>Your ' + (m.limiter === 'gpu' ? 'graphics card' : 'CPU') + ' is the limit, but nothing in our list gives a 25% gain here. Try lowering the preset or turning on upscaling.</p>';
		}
		html += '<p><a class="pcp-fps-btn" href="' + esc(builderUrl) + '">Plan a build in PC Builder India</a></p></div>';

		html += '<p class="pcp-fps-disclaimer">This is an estimate built from published benchmarks, not a measurement of your PC. Real FPS changes with drivers, game patches, the scene you\'re in, cooling and background apps.' + (howUrl ? ' <a href="' + esc(howUrl) + '">How this calculator works</a>.' : '') + '</p>';
		out.innerHTML = html;
	}

	/* ---------- Init ---------- */
	var gpus = data.gpus.slice().sort(function (a, b) { return (b.rel['1440p'] || 0) - (a.rel['1440p'] || 0); });
	var cpus = data.cpus.slice().sort(function (a, b) { return (b.rel_gaming_1080p || 0) - (a.rel_gaming_1080p || 0); });
	var games = data.games.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
	Combo('cpu', cpus, cpuMeta);
	Combo('gpu', gpus, gpuMeta);
	Combo('game', games, gameMeta);
	['#pcp-fps-res', '#pcp-fps-preset', '#pcp-fps-upscaling', '#pcp-fps-rt', '#pcp-fps-fg', '#pcp-fps-target'].forEach(function (s) {
		$(s).addEventListener('change', update);
	});
	root.classList.add('is-ready');
	update();
})();
