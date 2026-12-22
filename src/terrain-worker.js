'use strict';
// A cache key identifies both the exercise and the strip. A delayed result
// can never replace another exercise's gates, even at identical coordinates.
const revision=self.location.search;
importScripts(...['flight.js','geometry.js','world.js','chunks.js'].map(name=>name+revision));
self.onmessage=({data:{index,course,key}})=>{
  const data=Rush.buildChunk(index,course);
  self.postMessage({key,data},[data.vertices.buffer,data.indices.buffer,data.banks.buffer,...data.props.map(p=>p.values.buffer)]);
};
