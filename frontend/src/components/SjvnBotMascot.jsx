import React, { useState, useEffect, useId } from 'react';

/**
 * SJVN Energy Mascot Bot — "Urja" (ऊर्जा)
 *
 * A round, puffy cloud head with a glossy red bolt on the forehead, a soft
 * visor face and a tiny chibi body with "SJVN" on the belly. It reacts to the
 * sign-in form:
 *  - idle: happy "^ ^" eyes, a little open smile, blush, twinkling sparkles
 *    and a small wave now and then
 *  - typing the email: leans in and looks down at the field, eyes following
 *    the text
 *  - typing the password: both paws cover the eyes
 *  - password shown: one paw drops and an eye peeks out
 *  - error: dizzy "x x" eyes; loading: a spinner on the visor
 */
export default function SjvnBotMascot({
  inputFocus = null, // 'email' | 'password' | null
  showPassword = false,
  textLength = 0,
  isError = false,
  isLoading = false,
  size = 145,
  className = '',
}) {
  const [blink, setBlink] = useState(false);
  // Gradient and filter ids must be unique on the page; useId's colons are
  // not safe inside url(#…), so they are stripped.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const id = (name) => `urja-${name}-${uid}`;
  const url = (name) => `url(#${id(name)})`;

  // Natural blinking every 3.5–5.5 s
  useEffect(() => {
    let timeoutId;
    let reopenId;
    const scheduleBlink = () => {
      timeoutId = setTimeout(() => {
        setBlink(true);
        reopenId = setTimeout(() => {
          setBlink(false);
          scheduleBlink();
        }, 150);
      }, Math.random() * 2000 + 3500);
    };
    scheduleBlink();
    return () => { clearTimeout(timeoutId); clearTimeout(reopenId); };
  }, []);

  // Eyes follow the email text as it grows, looking down at the field
  const gazeProgress = Math.min(Math.max(textLength / 28, 0), 1);
  const eyeTrackX = inputFocus === 'email' ? (gazeProgress - 0.5) * 8 : 0;
  const eyeTrackY = inputFocus === 'email' ? 3.5 : 0;

  const isCoveringEyes = inputFocus === 'password' && !showPassword;
  const isPeeking = inputFocus === 'password' && showPassword;
  const isTypingEmail = inputFocus === 'email';
  const isIdle = !inputFocus && !isError && !isLoading;

  const leanTransform = isTypingEmail
    ? `scale(0.88) translateY(3.5px) rotate(${4 + (textLength % 2 === 0 ? 0.7 : -0.7)}deg)`
    : isCoveringEyes
    ? 'scale(0.88) translateY(1.5px)'
    : 'scale(0.88)';

  const EYE = '#67e8f9';
  const OUTLINE = '#5b9cf6';
  const blushOpacity = inputFocus === 'password' ? 1 : 0.8;

  // A chubby arm: soft blue outline with a white sleeve inside
  const Arm = ({ d }) => (
    <>
      <path d={d} stroke={OUTLINE} strokeWidth="11.5" strokeLinecap="round" fill="none" />
      <path d={d} stroke="#ffffff" strokeWidth="8.5" strokeLinecap="round" fill="none" />
    </>
  );
  // A round mitten paw with a little shine
  const Paw = ({ cx, cy, r = 6.5 }) => (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={url('glove')} stroke="#2563eb" strokeWidth="1.5" />
      <ellipse cx={cx - r * 0.32} cy={cy - r * 0.36} rx={r * 0.36} ry={r * 0.24} fill="#ffffff" opacity="0.75" />
    </g>
  );
  // A four-point sparkle
  const Sparkle = ({ x, y, s = 1, className: cls }) => (
    <path
      className={cls}
      transform={`translate(${x} ${y}) scale(${s})`}
      d="M 0 -6 C 0.8 -1.6, 1.6 -0.8, 6 0 C 1.6 0.8, 0.8 1.6, 0 6 C -0.8 1.6, -1.6 0.8, -6 0 C -1.6 -0.8, -0.8 -1.6, 0 -6 Z"
      fill="#fde68a"
      stroke="#fbbf24"
      strokeWidth="0.6"
    />
  );

  return (
    <div
      className={`sjvn-bot-mascot-wrap ${className}`}
      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', userSelect: 'none' }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size * 1.12}
        viewBox="0 0 170 185"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        style={{
          overflow: 'visible',
          filter: 'drop-shadow(0 10px 20px rgba(59, 130, 246, 0.2))',
          transition: 'transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)',
          transform: isError ? 'rotate(-3deg) scale(0.98)' : 'none',
        }}
      >
        <defs>
          <filter id={id('eyeGlow')} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="1.4" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <filter id={id('boltGlow')} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="1.6" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <filter id={id('soft')} x="-20%" y="-50%" width="140%" height="200%">
            <feGaussianBlur stdDeviation="2.2" />
          </filter>

          {/* Puffy cloud: bright white on top, melting into sky blue */}
          <radialGradient id={id('cloud')} cx="50%" cy="28%" r="78%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="45%" stopColor="#f0f8ff" />
            <stop offset="78%" stopColor="#cfe8ff" />
            <stop offset="100%" stopColor="#a5d4fb" />
          </radialGradient>
          <linearGradient id={id('rim')} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#b4d4ff" />
            <stop offset="100%" stopColor="#5b9cf6" />
          </linearGradient>

          <linearGradient id={id('body')} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="70%" stopColor="#f5faff" />
            <stop offset="100%" stopColor="#dcefff" />
          </linearGradient>
          <linearGradient id={id('glove')} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#7cc4ff" />
            <stop offset="55%" stopColor="#3b8df0" />
            <stop offset="100%" stopColor="#2563eb" />
          </linearGradient>
          <linearGradient id={id('letters')} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#0ea5e9" />
            <stop offset="100%" stopColor="#2563eb" />
          </linearGradient>

          {/* Visor: deep navy glass with a faint indigo glow at the bottom */}
          <linearGradient id={id('glass')} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#111a3a" />
            <stop offset="100%" stopColor="#202a5c" />
          </linearGradient>
          <radialGradient id={id('blush')} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ff8fab" stopOpacity="1" />
            <stop offset="100%" stopColor="#ff8fab" stopOpacity="0" />
          </radialGradient>

          {/* Glossy bolt: coral to deep red */}
          <linearGradient id={id('bolt')} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ff7a7a" />
            <stop offset="55%" stopColor="#ef4444" />
            <stop offset="100%" stopColor="#d61f2c" />
          </linearGradient>
        </defs>

        {/* ===== Ground shadow ===== */}
        <ellipse cx="85" cy="173" rx="34" ry="5" fill="rgba(59, 130, 246, 0.22)" filter={url('soft')} className="urja-shadow" />

        {/* ===== Little bean feet ===== */}
        <g id="legs">
          {[77, 93].map((cx) => (
            <g key={cx}>
              <rect x={cx - 5.5} y="146" width="11" height="12" rx="5" fill="#ffffff" stroke={OUTLINE} strokeWidth="1.5" />
              <ellipse cx={cx} cy="160" rx="8.5" ry="5.6" fill={url('glove')} stroke="#2563eb" strokeWidth="1.5" />
              <ellipse cx={cx - 2.2} cy="158.2" rx="3.4" ry="1.5" fill="#ffffff" opacity="0.7" />
            </g>
          ))}
        </g>

        {/* ===== Chubby body with SJVN on the belly ===== */}
        <g
          id="body"
          style={{
            transformOrigin: '85px 140px',
            transition: 'transform 0.25s ease',
            transform: isTypingEmail ? 'translateY(2px) rotate(1.5deg)' : 'none',
          }}
        >
          <rect x="61" y="117" width="48" height="38" rx="19" fill={url('body')} stroke={OUTLINE} strokeWidth="2" />
          <ellipse cx="85" cy="139" rx="16" ry="10.5" fill="#e3f2ff" opacity="0.9" />
          <ellipse cx="70" cy="126" rx="3.2" ry="2" fill="#ffffff" />
          <text
            x="85"
            y="142.5"
            textAnchor="middle"
            fill={url('letters')}
            fontSize="10.5"
            fontWeight="900"
            fontFamily="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
            letterSpacing="0.07em"
          >
            SJVN
          </text>
        </g>

        {/* ===== Puffy cloud head ===== */}
        <g
          id="cloud-head"
          style={{
            transformOrigin: '85px 116px',
            transition: 'transform 0.28s cubic-bezier(0.34, 1.4, 0.64, 1)',
            transform: leanTransform,
          }}
        >
          {/* Seven round lobes, a soft flat chin */}
          <path
            d="M 50 118
               A 22 22 0 0 1 29 92
               A 22 22 0 0 1 37 55
               A 25 25 0 0 1 65 30
               A 24 24 0 0 1 105 30
               A 25 25 0 0 1 133 55
               A 22 22 0 0 1 141 92
               A 22 22 0 0 1 120 118
               Q 85 127 50 118 Z"
            fill={url('cloud')}
            stroke={url('rim')}
            strokeWidth="2.6"
            strokeLinejoin="round"
          />

          {/* Soft shine on the lobes */}
          <path d="M 70 27 C 77 21, 93 21, 100 27" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" opacity="0.95" />
          <ellipse cx="43" cy="60" rx="5" ry="8.5" fill="#ffffff" opacity="0.75" transform="rotate(-30 43 60)" />
          <ellipse cx="127" cy="60" rx="5" ry="8.5" fill="#ffffff" opacity="0.6" transform="rotate(30 127 60)" />
          <circle cx="52" cy="47" r="1.8" fill="#ffffff" opacity="0.9" />

          {/* Rounded, glossy bolt on the forehead */}
          <g className="urja-bolt" filter={url('boltGlow')}>
            <path
              d="M 91 30.5 L 77 49.5 L 85.5 49.5 L 80.5 62.5 L 95.5 43 L 87 43 Z"
              fill={url('bolt')}
              stroke="#d61f2c"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <path d="M 88.2 35.1 L 82 44.1" stroke="#ffffff" strokeWidth="1.3" strokeLinecap="round" opacity="0.75" />
          </g>

          {/* ===== Visor face ===== */}
          <g id="screen" transform="translate(85, 90)">
            <rect x="-36" y="-23" width="72" height="46" rx="21" fill={url('glass')} stroke="#1b2550" strokeWidth="2.4" />
            <rect x="-33" y="-20" width="66" height="40" rx="18" fill="none" stroke={EYE} strokeWidth="1" strokeOpacity="0.28" />
            {/* glass glare */}
            <path d="M -25 -14 C -12 -20, 12 -20, 25 -14 C 12 -17, -12 -17, -25 -14 Z" fill="#ffffff" opacity="0.26" />
            <ellipse cx="23" cy="-13" rx="2.6" ry="1.3" fill="#ffffff" opacity="0.7" />
            <circle cx="27.5" cy="-10.5" r="0.9" fill="#ffffff" opacity="0.55" />

            {/* blush */}
            <ellipse cx="-23" cy="8" rx="7.5" ry="4.2" fill={url('blush')} opacity={blushOpacity} style={{ transition: 'opacity 0.25s ease' }} />
            <ellipse cx="23" cy="8" rx="7.5" ry="4.2" fill={url('blush')} opacity={blushOpacity} style={{ transition: 'opacity 0.25s ease' }} />

            {/* eyes and mouth */}
            <g transform={`translate(${eyeTrackX}, ${eyeTrackY})`} filter={url('eyeGlow')}>
              {isLoading && (
                <g>
                  <circle cx="0" cy="0" r="9" stroke={EYE} strokeWidth="2.6" strokeDasharray="14 7" className="animate-spin" />
                  <circle cx="0" cy="0" r="3" fill={EYE} />
                </g>
              )}

              {!isLoading && isError && (
                <g stroke="#fb7185" strokeWidth="2.8" strokeLinecap="round">
                  <line x1="-17" y1="-4" x2="-9" y2="4" />
                  <line x1="-9" y1="-4" x2="-17" y2="4" />
                  <line x1="9" y1="-4" x2="17" y2="4" />
                  <line x1="17" y1="-4" x2="9" y2="4" />
                  <path d="M -4 9 C -2 7, 2 7, 4 9" fill="none" strokeWidth="2.2" />
                </g>
              )}

              {!isLoading && !isError && isPeeking && (
                <g>
                  <path d="M -18 0 C -14 -5, -8 -5, -4 0" stroke={EYE} strokeWidth="3.6" strokeLinecap="round" fill="none" />
                  <circle cx="12" cy="-0.5" r="6.4" fill={EYE} />
                  <circle cx="10.2" cy="-2.6" r="2.4" fill="#ffffff" />
                  <circle cx="14.2" cy="1.8" r="1.1" fill="#ffffff" />
                  <path d="M -3 6 Q 0 9.5, 3 6" stroke={EYE} strokeWidth="2.4" strokeLinecap="round" fill="none" />
                </g>
              )}

              {!isLoading && !isError && !isPeeking && (
                blink || isCoveringEyes ? (
                  <g>
                    <path d="M -18 1 C -14 -3.5, -8 -3.5, -4 1" stroke={EYE} strokeWidth="3.6" strokeLinecap="round" fill="none" />
                    <path d="M 4 1 C 8 -3.5, 14 -3.5, 18 1" stroke={EYE} strokeWidth="3.6" strokeLinecap="round" fill="none" />
                  </g>
                ) : isTypingEmail ? (
                  <g>
                    <circle cx="-12" cy="1" r="6" fill={EYE} />
                    <circle cx="-14" cy="-1.1" r="2.2" fill="#ffffff" />
                    <circle cx="-9.6" cy="3" r="1" fill="#ffffff" />
                    <circle cx="12" cy="1" r="6" fill={EYE} />
                    <circle cx="10" cy="-1.1" r="2.2" fill="#ffffff" />
                    <circle cx="14.4" cy="3" r="1" fill="#ffffff" />
                    <ellipse cx="0" cy="7.5" rx="2.3" ry="1.9" fill={EYE} />
                  </g>
                ) : (
                  <g>
                    {/* happy ^ ^ eyes */}
                    <path d="M -19 1 C -15 -6.5, -8 -6.5, -4 1" stroke={EYE} strokeWidth="4" strokeLinecap="round" fill="none" />
                    <path d="M 4 1 C 8 -6.5, 15 -6.5, 19 1" stroke={EYE} strokeWidth="4" strokeLinecap="round" fill="none" />
                    {/* little open smile with a pink tongue */}
                    <path d="M -5 5.5 C -5 12, 5 12, 5 5.5 Q 0 6.8, -5 5.5 Z" fill={EYE} stroke={EYE} strokeWidth="1" strokeLinejoin="round" />
                    <path d="M -2.8 9.8 Q 0 7.9, 2.8 9.8 Q 0 11.9, -2.8 9.8 Z" fill="#ff8fab" />
                  </g>
                )
              )}
            </g>
          </g>
        </g>

        {/* ===== Sparkles around the head (idle only) ===== */}
        {isIdle && (
          <g>
            <Sparkle x={26} y={40} s={0.8} className="urja-twinkle" />
            <Sparkle x={147} y={34} s={0.62} className="urja-twinkle urja-twinkle-late" />
            <Sparkle x={150} y={104} s={0.48} className="urja-twinkle urja-twinkle-later" />
          </g>
        )}

        {/* ===== Arms at the sides ===== */}
        {!isCoveringEyes && !isPeeking && (
          <g
            id="normal-cute-arms"
            style={{ transition: 'transform 0.25s ease', transform: isTypingEmail ? 'translateY(2px)' : 'none' }}
          >
            <g>
              <Arm d={isTypingEmail ? 'M 64 126 Q 53 130 53 140' : 'M 65 126 Q 53 130 51 140'} />
              <Paw cx={isTypingEmail ? 53 : 50.5} cy={141} />
            </g>
            {/* the right arm waves now and then while idle */}
            <g className={isIdle ? 'urja-wave' : undefined} style={{ transformOrigin: '106px 126px' }}>
              <Arm d={isTypingEmail ? 'M 106 126 Q 117 130 117 140' : 'M 105 126 Q 117 130 119 140'} />
              <Paw cx={isTypingEmail ? 117 : 119.5} cy={141} />
            </g>
          </g>
        )}

        {/* ===== Paws over the eyes (password) ===== */}
        {(isCoveringEyes || isPeeking) && (
          <g id="covering-cute-arms" style={{ animation: 'armsSpringUp 0.32s cubic-bezier(0.34, 1.56, 0.64, 1)' }}>
            <Arm d="M 66 125 C 56 116, 60 101, 72 95" />
            <Paw cx={74} cy={92} r={8.6} />
            {isCoveringEyes ? (
              <g>
                <Arm d="M 104 125 C 114 116, 110 101, 98 95" />
                <Paw cx={96} cy={92} r={8.6} />
              </g>
            ) : (
              <g>
                <Arm d="M 104 125 C 113 119, 110 109, 99 106" />
                <Paw cx={97} cy={104} r={8} />
              </g>
            )}
          </g>
        )}
      </svg>
    </div>
  );
}
