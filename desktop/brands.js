// One entry per brand. N is the channel. Full is used when a camera is clicked, small in the grid.
export const BRANDS = [
  // From Uniview's own tech notes; Alibi Vigilant is reported to be made by Uniview. Not checked on a real one yet.
  { id: 'uniview', name: 'Alibi Vigilant / Uniview', full: n => `/unicast/c${n}/s0/live`, small: n => `/unicast/c${n}/s1/live`,
    replay: (n, begin, end) => `/c${n}/b${begin}/e${end}/replay/` },
  { id: 'hikvision', name: 'Alibi Witness / Hikvision / LTS', full: n => `/Streaming/Channels/${n}01`, small: n => `/Streaming/Channels/${n}02` },
  { id: 'dahua', name: 'Dahua / Amcrest', full: n => `/cam/realmonitor?channel=${n}&subtype=0`, small: n => `/cam/realmonitor?channel=${n}&subtype=1` },
  { id: 'reolink', name: 'Reolink', full: n => `/h264Preview_${String(n).padStart(2, '0')}_main`, small: n => `/h264Preview_${String(n).padStart(2, '0')}_sub` },
];
export const brandById = id => BRANDS.find(b => b.id === id);
