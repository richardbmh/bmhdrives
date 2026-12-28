#!/usr/bin/env node
// A stand-in for lsblk -J for a burn-in's checks, in tests: the drive a plain disk with nothing on it, unless
// the file named in FAKE_MOUNTED_FILE names it (it then has a mounted partition) or FAKE_ZFS does (a ZFS member).
import fs from 'node:fs';
const dev = process.argv[process.argv.length - 1];
let mounted = '';
try { mounted = fs.readFileSync(process.env.FAKE_MOUNTED_FILE || '', 'utf8').trim(); } catch { /* none */ }
const node = { name: dev, type: 'disk', fstype: null, mountpoint: null };
if (mounted === dev) node.children = [{ name: `${dev}1`, type: 'part', fstype: 'ext4', mountpoint: '/srv/data' }];
if (process.env.FAKE_ZFS === dev) node.children = [{ name: `${dev}1`, type: 'part', fstype: 'zfs_member', mountpoint: null }];
process.stdout.write(JSON.stringify({ blockdevices: [node] }));
