'use strict';
// Geometry only. The generation prevents a previous exercise from supplying
// stale fixtures after a segment change.
importScripts('flight.js','geometry.js','world.js');
self.onmessage=({data:{index,generation,course}})=>{
  const vertices=new Float32Array(Rush.buildWorld(index,course).data);
  self.postMessage({index,generation,vertices},[vertices.buffer]);
};
