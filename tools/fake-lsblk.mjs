#!/usr/bin/env node
// A stand-in for lsblk -J for a burn-in's checks and the storage listing, in tests: each drive a plain disk with nothing on it, unless
// the file named in FAKE_MOUNTED_FILE names it (it then has a mounted partition) or FAKE_ZFS does (a ZFS member).
import fs from 'node:fs';
const last = process.argv[process.argv.length - 1];
// Without a device (the storage listing): every fake drive, with nothing mounted, unless named below.
const devs = last.startsWith('/dev/') ? [last] : String(process.env.FAKE_DRIVES || '/dev/sda').split(',');
let mounted = '';
try { mounted = fs.readFileSync(process.env.FAKE_MOUNTED_FILE || '', 'utf8').trim(); } catch { /* none */ }
// "listed:/dev/sda": the storage listing shows the mount too. Plain "/dev/sda": only a look at that drive
// does, as in a container, where the host's mounts don't show.
const listed = mounted.startsWith('listed:');
mounted = mounted.replace(/^listed:/, '');
if (!last.startsWith('/dev/') && !listed) mounted = '';
const nodes = devs.map((dev) => {
  const node = { name: dev, path: dev, type: 'disk', fstype: null, mountpoint: null };
  if (mounted === dev) node.children = [{ name: `${dev}1`, path: `${dev}1`, type: 'part', fstype: 'ext4', mountpoint: '/srv/data', fssize: '1000000000', fsused: '1000' }];
  if (process.env.FAKE_ZFS === dev) node.children = [{ name: `${dev}1`, path: `${dev}1`, type: 'part', fstype: 'zfs_member', mountpoint: null }];
  return node;
});
process.stdout.write(JSON.stringify({ blockdevices: nodes }));
