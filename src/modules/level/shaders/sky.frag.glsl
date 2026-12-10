precision highp float;

// 3dcraft's dynamic_sky.gdshader, same maths and same parameters, drawn retro: the view direction is
// snapped to chunky screen cells (uCell device px), then the result goes through the project's ACES
// tonemap + exposure and is quantised to 5 bits per channel with an ordered 4x4 Bayer dither.
//
// CHANGE: added uWindSpeed (cloud drift multiplier). Needs uTime updated every frame from JS.

uniform mat4 uInvProj;
uniform mat3 uCamRot;
uniform vec2 uRes;
uniform float uCell;
uniform float uTime;
uniform float uWindSpeed;   // NEW: 1.0 = original speed, try 5.0-10.0 for visible drift
uniform float uExposure;
uniform vec3 uSunDir;
uniform vec3 uSunTint;
uniform float uDay;
uniform float uCover, uMood, uScale, uContrast, uBlue, uMoodStr, uBright, uHaze;
uniform vec3 uClearTint, uOverTint, uCloudLight, uCloudShadow;

float hash21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash21(i),hash21(i+vec2(1.0,0.0)),f.x),mix(hash21(i+vec2(0.0,1.0)),hash21(i+vec2(1.0,1.0)),f.x),f.y);}
float fbm(vec2 p){float v=0.0,a=0.52;for(int i=0;i<5;i++){v+=noise2(p)*a;p=p*2.02+vec2(8.2,3.7);a*=0.5;}return v;}
float hash31(vec3 p){p=fract(p*0.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
vec3 hash33(vec3 p){p=fract(p*vec3(0.1031,0.1030,0.0973));p+=dot(p,p.yxz+33.33);return fract((p.xxy+p.yxx)*p.zyx);}

vec3 star_layer(vec3 d,float n,float density,float size,float gain){
  vec3 p=d*n;vec3 id=floor(p);vec3 f=fract(p);
  if(hash31(id)>density)return vec3(0.0);
  float dist=length(f-(0.3+0.4*hash33(id)));
  float spot=1.0-smoothstep(0.0,size,dist);spot*=spot;
  float br=mix(0.25,1.0,pow(hash31(id+7.1),2.0));
  float tw=1.0-0.3*sin(uTime*(1.2+2.5*hash31(id+3.3))+hash31(id)*60.0);
  vec3 tint=mix(vec3(0.62,0.76,1.0),vec3(1.0,0.82,0.62),hash31(id+1.7));
  return tint*spot*br*tw*gain;
}

vec3 acesGodot(vec3 color){
  const float A=0.0245786,B=0.000090537,C=0.983729,D=0.4329510,E=0.238081;
  const mat3 rgb_to_rrt=mat3(vec3(0.59719,0.35458,0.04823),vec3(0.07600,0.90834,0.01566),vec3(0.02840,0.13383,0.83777));
  const mat3 odt_to_rgb=mat3(vec3(1.60475,-0.53108,-0.07367),vec3(-0.10208,1.10813,-0.00605),vec3(-0.00327,-0.07276,1.07602));
  const float bias=1.8;
  vec3 c=(color*bias)*rgb_to_rrt;   // tables are row-major: v*M (GLSL M*v would use the transpose and tint everything green)
  c=(c*(c+A)-B)/(c*(C*c+D)+E);
  c=c*odt_to_rgb;
  vec3 w=vec3(bias)*rgb_to_rrt;
  w=(w*(w+A)-B)/(w*(C*w+D)+E);
  w=w*odt_to_rgb;
  return clamp(c/w,0.0,1.0);
}
vec3 toSrgb(vec3 c){return mix(c*12.92,1.055*pow(c,vec3(1.0/2.4))-0.055,step(vec3(0.0031308),c));}
float bayer4(vec2 cell){
  vec2 q=mod(cell,4.0);
  const float t[16]=float[16](0.0,8.0,2.0,10.0,12.0,4.0,14.0,6.0,3.0,11.0,1.0,9.0,15.0,7.0,13.0,5.0);
  return (t[int(q.x)+4*int(q.y)]+0.5)/16.0;
}

void main(){
  vec2 cell=floor(gl_FragCoord.xy/uCell);
  vec2 snapped=(cell+0.5)*uCell;
  vec2 ndc=snapped/uRes*2.0-1.0;
  vec4 v=uInvProj*vec4(ndc,1.0,1.0);
  vec3 d=normalize(uCamRot*normalize(v.xyz/v.w));

  float day=clamp(uDay,0.0,1.0);float mood=clamp(uMood,0.0,1.0);float cover=clamp(uCover,0.0,1.0);
  float horizon=smoothstep(-0.10,0.40,d.y);
  vec3 dayZenith=vec3(0.18,0.39,0.68)*uBlue;vec3 dayHorizon=vec3(0.78,0.73,0.61)*mix(1.0,uBlue,0.22);
  vec3 twilightZenith=vec3(0.025,0.035,0.065);vec3 twilightHorizon=vec3(0.30,0.24,0.19)*mix(0.12,1.0,smoothstep(0.0,0.1,day));
  vec3 zenith=mix(twilightZenith,dayZenith,day);vec3 horizonCol=mix(twilightHorizon,dayHorizon,day);
  vec3 clearSky=mix(horizonCol,zenith,horizon)*mix(vec3(1.0),uClearTint,0.42);
  float dl=smoothstep(0.0,0.5,day);
  vec3 overcastZenith=mix(vec3(0.015,0.021,0.02),vec3(0.22,0.27,0.25),dl)*uOverTint;
  vec3 overcastHorizon=mix(vec3(0.03,0.032,0.027),vec3(0.43,0.45,0.39),dl)*uOverTint;
  vec3 moodySky=mix(overcastHorizon,overcastZenith,horizon);
  vec3 col=mix(clearSky,moodySky,clamp(mood*uMoodStr,0.0,1.0));

  // CHANGED: wind scaled by uWindSpeed
  vec2 uv=d.xz/max(d.y+0.28,0.10);vec2 wind=vec2(uTime*0.006,uTime*0.0022)*uWindSpeed;
  float warp=fbm(uv*0.72*uScale+wind);float cloudField=fbm(uv*2.55*uScale+wind+vec2(warp*1.5,-warp*0.9));
  cloudField=cloudField*0.78+fbm(uv*6.1*uScale-wind*1.7)*0.22;
  cloudField=clamp((cloudField-0.5)*uContrast+0.5,0.0,1.0);
  float effectiveCover=clamp(cover+mood*0.18,0.0,1.0);
  float threshold=mix(0.72,0.40,effectiveCover);
  float cloud=smoothstep(threshold,threshold+0.09,cloudField);
  float sunlit=smoothstep(0.0,0.3,day);
  float cloudMask=cloud*smoothstep(-0.16,0.62,d.y)*mix(0.5,1.0,sunlit);
  vec3 cloudLit=mix(uCloudLight*0.82,uCloudLight,day)*uBright*mix(0.05,1.0,sunlit);
  vec3 cloudShade=mix(uCloudShadow*0.36,uCloudShadow*0.58,day)*uBright*mix(0.05,1.0,sunlit);
  cloudLit=mix(cloudLit,uCloudLight*0.62,mood*0.58);
  cloudShade=mix(cloudShade,uCloudShadow*0.28,mood*0.82);
  float underside=mix(0.34,0.62,smoothstep(0.18,0.62,d.y));
  vec3 cloudColor=mix(cloudShade,cloudLit,underside);
  cloudColor=mix(cloudShade*0.72,cloudColor,smoothstep(threshold-0.06,threshold+0.36,cloudField));
  float silverLining=pow(max(dot(normalize(vec3(d.x,0.22,d.z)),normalize(uSunDir)),0.0),5.0)*(1.0-cloud*0.45);
  cloudColor=mix(cloudColor,cloudLit*1.12,silverLining*day*0.42);
  col=mix(col,cloudColor,cloudMask*mix(0.92,0.99,mood));

  float sunDot=max(dot(d,normalize(uSunDir)),0.0);float sunVisibility=1.0-cloudMask*effectiveCover;
  float disc=pow(sunDot,900.0)*18.0;float halo=pow(sunDot,18.0)*0.38;
  col+=uSunTint*(disc+halo)*smoothstep(0.0,0.1,day)*sunVisibility;
  float night=1.0-smoothstep(0.0,0.14,day);
  if(night>0.0){
    float below=smoothstep(-0.02,0.22,d.y)*(1.0-cloudMask);
    vec3 st=star_layer(d,170.0,0.30,0.20,1.0)+star_layer(d,62.0,0.16,0.14,2.4)+star_layer(d,24.0,0.07,0.10,4.0);
    col+=st*night*below;
  }
  if(uHaze>0.0){
    vec3 hzClear=mix(horizonCol,zenith,0.104)*mix(vec3(1.0),uClearTint,0.42);
    vec3 hzMood=mix(overcastHorizon,overcastZenith,0.104);
    vec3 hz=mix(hzClear,hzMood,clamp(mood*uMoodStr,0.0,1.0));
    float top=0.015+0.07*uHaze;
    float w=pow(1.0-smoothstep(0.0,top,d.y),1.5)*clamp(uHaze*3.0,0.0,1.0);
    col=mix(col,hz,w);
  }

  // project look: background energy 0.65, ACES + exposure, then 5-bit ordered-dither quantisation
  vec3 o=toSrgb(acesGodot(col*0.65*uExposure));
  float b=bayer4(cell);
  o=floor(o*31.0+b)/31.0;
  gl_FragColor=vec4(o,1.0);
}
