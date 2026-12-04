/*!
 * PC Pulses FPS Calculator - estimation engine
 * Version 1.0.0
 *
 * Pure functions, no DOM. Tune behaviour in data/calibration.json, not here.
 *
 * HOW THE ESTIMATE WORKS
 * 1. GPU-limited FPS
 *    gpu_fps(res) = game.gpu_ref_fps[res] x gpu.rel[res] / 100
 *    game.gpu_ref_fps is the measured average FPS of the review's reference card;
 *    gpu.rel is each card's measured relative performance from the same review.
 *    Upscaling renders at a lower internal resolution: FPS is interpolated between
 *    the measured 1080p / 1440p / 4K points on a log-log curve of megapixels,
 *    then multiplied by the upscaler's overhead.
 *    Then x preset multiplier x ray tracing multiplier x VRAM penalty.
 * 2. CPU-limited FPS (does NOT depend on resolution)
 *    cpu_fps = game.cpu_ref_fps_1080p x cpu.rel_gaming_1080p / 100 (x RT CPU cost)
 *    measured at 1080p with a very fast GPU, so the CPU is the bottleneck.
 * 3. Result = min(cpu_fps, gpu_fps), then the game's engine cap if it has one.
 * 4. Shown as a range (calibration.range) because real FPS varies by scene,
 *    drivers, patches, cooling and background apps.
 * Frame generation is reported separately and never added to the base FPS.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.PCPFpsEngine = factory();
	}
})(typeof self !== 'undefined' ? self : this, function () {
	'use strict';

	var RES = ['1080p', '1440p', '4k'];

	function isNum(v) { return typeof v === 'number' && isFinite(v); }

	/** FPS of this GPU in this game at a given internal megapixel count. null if data missing. */
	function gpuFpsAtMegapixels(game, gpu, mp, cal) {
		var pts = [];
		for (var i = 0; i < RES.length; i++) {
			var r = RES[i];
			var ref = game.gpu_ref_fps && game.gpu_ref_fps[r];
			var rel = gpu.rel && gpu.rel[r];
			if (!isNum(ref) || !isNum(rel)) { return null; }
			pts.push({ mp: cal.resolutions[r].megapixels, fps: ref * rel / 100 });
		}
		// Pick the segment to interpolate (or extrapolate) on.
		var a, b;
		if (mp <= pts[1].mp) { a = pts[0]; b = pts[1]; } else { a = pts[1]; b = pts[2]; }
		var slope = (Math.log(b.fps) - Math.log(a.fps)) / (Math.log(b.mp) - Math.log(a.mp));
		var fps = Math.exp(Math.log(a.fps) + slope * (Math.log(mp) - Math.log(a.mp)));
		// Below 1080p, don't extrapolate more than 60% above the measured 1080p value.
		if (mp < pts[0].mp) { fps = Math.min(fps, pts[0].fps * 1.6); }
		return fps;
	}

	function vramNeed(game, res, opts, cal) {
		var need = game.vram_gb_needed && game.vram_gb_needed[res];
		if (!isNum(need)) { return null; }
		need = need * (cal.preset_vram_factor[opts.preset] || 1);
		if (opts.rt) { need += cal.ray_tracing.vram_extra_gb; }
		return need;
	}

	/** List of data fields this combination needs that are still missing. */
	function missingData(game, cpu, gpu) {
		var miss = [];
		RES.forEach(function (r) {
			if (!isNum(game.gpu_ref_fps && game.gpu_ref_fps[r])) { miss.push(game.name + ': reference FPS at ' + r); }
			if (!isNum(gpu.rel && gpu.rel[r])) { miss.push(gpu.name + ': relative performance at ' + r); }
		});
		if (!isNum(game.cpu_ref_fps_1080p)) { miss.push(game.name + ': CPU benchmark'); }
		if (!isNum(cpu.rel_gaming_1080p)) { miss.push(cpu.name + ': gaming performance'); }
		return miss;
	}

	function upscalerAvailable(mode, gpu, game) {
		if (mode === 'off') { return true; }
		var ups = gpu.upscalers || [];
		var sup = game.supports || {};
		return ups.some(function (u) { return sup[u]; });
	}

	function upscalerName(gpu, game) {
		var order = gpu.vendor === 'nvidia' ? ['dlss', 'fsr', 'xess'] : gpu.vendor === 'intel' ? ['xess', 'fsr'] : ['fsr', 'xess'];
		var sup = game.supports || {};
		var ups = gpu.upscalers || [];
		for (var i = 0; i < order.length; i++) {
			if (ups.indexOf(order[i]) !== -1 && sup[order[i]]) { return order[i].toUpperCase(); }
		}
		return null;
	}

	/** Which frame generation family this GPU can use in this game ('dlss' | 'fsr' | 'xess'), or null. */
	function frameGenFamily(gpu, game) {
		var fams = gpu.frame_gen_families || [];
		var sup = (game.supports && Array.isArray(game.supports.frame_gen)) ? game.supports.frame_gen : [];
		for (var i = 0; i < fams.length; i++) {
			if (sup.indexOf(fams[i]) !== -1) { return fams[i]; }
		}
		return null;
	}

	function frameGenAvailable(gpu, game) {
		return frameGenFamily(gpu, game) !== null;
	}

	/** Calibration key for the frame generation this GPU would use in this game. */
	function frameGenKey(gpu, game) {
		var fam = frameGenFamily(gpu, game);
		if (fam === 'dlss') { return gpu.frame_gen; } // dlss3 or dlss4
		if (fam === 'fsr') { return 'fsr3'; }
		if (fam === 'xess') { return 'xess-fg'; }
		return null;
	}

	/** Core estimate for one resolution. */
	function estimateAt(game, cpu, gpu, res, opts, cal) {
		var up = cal.upscaling[opts.upscaling] || cal.upscaling.off;
		var useUp = opts.upscaling !== 'off' && upscalerAvailable(opts.upscaling, gpu, game);
		var scale = useUp ? up.scale : 1;
		var mp = cal.resolutions[res].megapixels * scale * scale;

		var gpuFps = gpuFpsAtMegapixels(game, gpu, mp, cal);
		var cpuFps = isNum(game.cpu_ref_fps_1080p) && isNum(cpu.rel_gaming_1080p) ? game.cpu_ref_fps_1080p * cpu.rel_gaming_1080p / 100 : null;
		if (gpuFps === null || cpuFps === null) { return null; }

		if (useUp) { gpuFps *= up.overhead; }
		gpuFps *= cal.presets[opts.preset] || 1;

		var rtOn = !!(opts.rt && game.supports && game.supports.rt);
		if (rtOn) {
			gpuFps *= cal.ray_tracing.gpu[gpu.vendor] || 0.6;
			cpuFps *= cal.ray_tracing.cpu;
		}

		// VRAM need follows the internal render resolution's bracket.
		var vramRes = res;
		if (useUp) { vramRes = mp <= cal.resolutions['1080p'].megapixels ? '1080p' : mp <= cal.resolutions['1440p'].megapixels ? '1440p' : '4k'; }
		var need = vramNeed(game, vramRes, { preset: opts.preset, rt: rtOn }, cal);
		var vramShort = false;
		if (need !== null && isNum(gpu.vram_gb) && need > gpu.vram_gb * cal.vram_penalty.tolerance_ratio) {
			vramShort = true;
			gpuFps *= need / gpu.vram_gb <= cal.vram_penalty.mild_over_ratio ? cal.vram_penalty.mild : cal.vram_penalty.severe;
		}

		var fps = Math.min(cpuFps, gpuFps);
		var capped = false;
		if (isNum(game.fps_cap) && fps >= game.fps_cap) { fps = game.fps_cap; capped = true; }

		var limiter;
		var m = cal.limiter_margin;
		if (capped) { limiter = 'cap'; }
		else if (cpuFps < gpuFps * (1 - m)) { limiter = 'cpu'; }
		else if (gpuFps < cpuFps * (1 - m)) { limiter = 'gpu'; }
		else { limiter = 'balanced'; }

		return {
			res: res,
			fps: fps,
			low: capped ? Math.min(fps, fps * cal.range.low) : fps * cal.range.low,
			high: capped ? fps : fps * cal.range.high,
			cpuFps: cpuFps,
			gpuFps: gpuFps,
			limiter: limiter,
			capped: capped,
			vramShort: vramShort,
			vramNeed: need,
			rtOn: rtOn,
			upscaler: useUp ? upscalerName(gpu, game) : null
		};
	}

	function frameGen(result, gpu, game, cal) {
		if (!result || !frameGenAvailable(gpu, game)) { return null; }
		var fg = cal.frame_generation[frameGenKey(gpu, game)];
		if (!fg) { return null; }
		return {
			label: fg.label,
			fps: result.fps * fg.mult,
			lowBase: result.fps < cal.frame_generation.min_base_fps
		};
	}

	/** Suggest one upgrade for the part that limits FPS. */
	function suggestUpgrade(game, cpu, gpu, res, opts, cal, data, current) {
		if (!current || current.limiter === 'cap' || current.limiter === 'balanced') { return null; }
		var best = null;
		if (current.limiter === 'gpu') {
			var gpus = data.gpus.filter(function (g) { return g.type === gpu.type && g.id !== gpu.id; });
			gpus.sort(function (a, b) { return (a.rel[res] || 0) - (b.rel[res] || 0); });
			for (var i = 0; i < gpus.length; i++) {
				var r = estimateAt(game, cpu, gpus[i], res, opts, cal);
				if (r && r.fps >= current.fps * cal.upgrade_min_gain) { best = { part: 'gpu', item: gpus[i], result: r }; break; }
			}
		} else {
			var cpus = data.cpus.filter(function (c) { return c.id !== cpu.id; });
			cpus.sort(function (a, b) { return (a.rel_gaming_1080p || 0) - (b.rel_gaming_1080p || 0); });
			for (var j = 0; j < cpus.length; j++) {
				var rc = estimateAt(game, cpus[j], gpu, res, opts, cal);
				if (rc && rc.fps >= current.fps * cal.upgrade_min_gain) { best = { part: 'cpu', item: cpus[j], result: rc }; break; }
			}
		}
		return best;
	}

	function estimate(input, data) {
		var cal = data.calibration;
		var miss = missingData(input.game, input.cpu, input.gpu);
		if (miss.length) { return { ok: false, missing: miss }; }
		var main = estimateAt(input.game, input.cpu, input.gpu, input.res, input, cal);
		var byRes = RES.map(function (r) { return estimateAt(input.game, input.cpu, input.gpu, r, input, cal); });
		return {
			ok: true,
			main: main,
			byRes: byRes,
			frameGen: input.frameGen ? frameGen(main, input.gpu, input.game, cal) : null,
			upgrade: suggestUpgrade(input.game, input.cpu, input.gpu, input.res, input, cal, data, main)
		};
	}

	return {
		RES: RES,
		estimate: estimate,
		estimateAt: estimateAt,
		upscalerAvailable: upscalerAvailable,
		upscalerName: upscalerName,
		frameGenAvailable: frameGenAvailable,
		frameGenKey: frameGenKey,
		missingData: missingData
	};
});
