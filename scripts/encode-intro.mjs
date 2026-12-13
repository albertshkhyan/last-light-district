#!/usr/bin/env node
// Encodes the title-screen background clip into web files under public/assets/video/:
//   intro_1080.mp4, intro_720.mp4 (H.264 + AAC, faststart) and intro_poster.jpg.
// The clip is made loopable: its last LOOP_XFADE seconds dissolve (picture and sound) into its first
// LOOP_XFADE seconds, and the output starts at LOOP_XFADE, so the last frame leads straight into the first.
//   node scripts/encode-intro.mjs [--force] [--src /path/to/clip.mp4]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const force = args.includes('--force');
const srcIdx = args.indexOf('--src');
const SRC = srcIdx >= 0 ? args[srcIdx + 1]
  : path.join(process.env.HOME, 'Downloads/last-light-district-assets/library/video/intro/kling_intro_source.mp4');
const OUT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public/assets/video');
const LOOP_XFADE = 2.0;

if (!fs.existsSync(SRC)) { console.warn(`intro clip not found: ${SRC} (skipped)`); process.exit(0); }
fs.mkdirSync(OUT, { recursive: true });

const dur = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', SRC]).toString();
const body = dur - LOOP_XFADE; // length of the looped file
const X = LOOP_XFADE;

// [main] = src[X..dur]; [head] = src[0..X]; dissolve head over the last X seconds of main.
const filter = (h) => [
  `[0:v]trim=${X}:${dur},setpts=PTS-STARTPTS,format=yuv420p[mv]`,
  `[0:v]trim=0:${X},setpts=PTS-STARTPTS,format=yuv420p[hv]`,
  `[mv][hv]xfade=transition=fade:duration=${X}:offset=${(body - X).toFixed(3)},scale=-2:${h}:flags=lanczos[v]`,
  `[0:a]atrim=${X}:${dur},asetpts=PTS-STARTPTS[ma]`,
  `[0:a]atrim=0:${X},asetpts=PTS-STARTPTS[ha]`,
  `[ma][ha]acrossfade=d=${X}:c1=tri:c2=tri[a]`,
].join(';');

function encode(name, h, crf, maxrate) {
  const out = path.join(OUT, name);
  if (!force && fs.existsSync(out)) return console.log(`skip ${name}`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', SRC, '-filter_complex', filter(h), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-maxrate', maxrate, '-bufsize', '8M',
    '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '24', '-g', '48',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', out], { stdio: 'inherit' });
  console.log(`${name}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
}

encode('intro_1080.mp4', 1080, 24, '4.5M');
encode('intro_720.mp4', 720, 25, '2.2M');

const poster = path.join(OUT, 'intro_poster.jpg');
if (force || !fs.existsSync(poster)) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(OUT, 'intro_1080.mp4'), '-frames:v', '1',
    '-vf', 'scale=1280:-2', '-q:v', '5', poster]);
  console.log(`intro_poster.jpg: ${(fs.statSync(poster).size / 1e3).toFixed(0)} KB`);
}
