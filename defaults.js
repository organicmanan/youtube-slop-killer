var SLOP_DEFAULTS = {
  enabled: true,
  blockShorts: true,        // hide all YouTube Shorts and open Shorts links as normal videos
  mode: "blur",            // "hide" = remove so the next video takes its place; "blur" = blur with reason label
  aiFilter: true,
  minViews: 1000,           // anything under this many views is treated as slop (0 = off)
  likeRule: true,  viewThreshold: 100000, likePercent: 10,
  commentRule: true, commentPercent: 0.1,   // under viewThreshold, comments must be >= this % of views
  farmRule: true,
  maxUploadsPerDay: 3,                       // channel uploaded this many+ videos in last 24h => farm
  trustSubscribed: true,    // channels you subscribe to skip every rule except AI
  farmExemptSubs: 500000,   // trusted channels: this many subs or more skip like/comment/farm rules (0 = off)
  farmMaxSubs: 10000, farmMinVideos: 300     // under this many subs AND over this many videos => farm
};
