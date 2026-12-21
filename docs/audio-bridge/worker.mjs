import {analyzePCM,briefFor} from './engine.mjs?v=20261220b';
self.onmessage=e=>{try{const {channels,sr,source}=e.data;const report=analyzePCM(channels,sr,source,fraction=>self.postMessage({type:'progress',fraction}));self.postMessage({type:'done',report,ai_brief:briefFor(report)})}catch(error){self.postMessage({type:'error',message:error.message})}};
