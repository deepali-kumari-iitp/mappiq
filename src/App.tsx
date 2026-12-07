
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import MapPage from "./MapPage";

function CityScene() {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
      });
    } catch {
      return;
    }

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x071225, 35, 100);

    const camera = new THREE.PerspectiveCamera(
      38,
      container.clientWidth / container.clientHeight,
      0.1,
      200
    );

    camera.position.set(28, 27, 34);
    camera.lookAt(0, 0, 0);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    container.appendChild(renderer.domElement);

    const ambient = new THREE.AmbientLight(0x8dbbff, 1.7);
    scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xc5e6ff, 3);
    sun.position.set(15, 30, 15);
    sun.castShadow = true;
    scene.add(sun);

    const blueLight = new THREE.PointLight(0x168cff, 45, 45);
    blueLight.position.set(0, 8, 0);
    scene.add(blueLight);

    const cyanLight = new THREE.PointLight(0x00e5ff, 28, 35);
    cyanLight.position.set(-14, 5, -10);
    scene.add(cyanLight);

    // City ground
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(90, 90),
      new THREE.MeshStandardMaterial({
        color: 0x09172c,
        roughness: 0.85,
        metalness: 0.15,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.12;
    ground.receiveShadow = true;
    scene.add(ground);

    // City grid
    const grid = new THREE.GridHelper(90, 45, 0x164a78, 0x142c4c);
    grid.position.y = -0.08;
    scene.add(grid);

    // Roads
    const roadMaterial = new THREE.MeshStandardMaterial({
      color: 0x101e35,
      roughness: 0.8,
      metalness: 0.25,
    });

    const roads = [
      { x: 0, z: 0, w: 7, d: 90 },
      { x: -19, z: 0, w: 4, d: 90 },
      { x: 19, z: 0, w: 4, d: 90 },
      { x: 0, z: 0, w: 90, d: 7 },
      { x: 0, z: -19, w: 90, d: 4 },
      { x: 0, z: 19, w: 90, d: 4 },
    ];

    roads.forEach((road) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(road.w, 0.12, road.d),
        roadMaterial
      );
      mesh.position.set(road.x, 0, road.z);
      mesh.receiveShadow = true;
      scene.add(mesh);
    });

    // Buildings
    const buildingGroup = new THREE.Group();
    const buildingMaterials = [
      0x142a48,
      0x172d4c,
      0x10243e,
      0x1b3455,
      0x12233b,
    ].map(
      (color) =>
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.3,
          metalness: 0.65,
          emissive: 0x071a35,
          emissiveIntensity: 0.5,
        })
    );

    for (let x = -38; x <= 38; x += 9) {
      for (let z = -38; z <= 38; z += 9) {
        if (Math.abs(x) < 7 || Math.abs(z) < 7) continue;

        const height = 3 + Math.random() * 12;
        const width = 3.5 + Math.random() * 1.4;
        const depth = 3.5 + Math.random() * 1.4;

        const building = new THREE.Mesh(
          new THREE.BoxGeometry(width, height, depth),
          buildingMaterials[
            Math.floor(Math.random() * buildingMaterials.length)
          ]
        );

        building.position.set(x, height / 2, z);
        building.castShadow = true;
        building.receiveShadow = true;
        buildingGroup.add(building);

        // Glowing rooftop
        const roof = new THREE.Mesh(
          new THREE.BoxGeometry(width * 0.7, 0.12, depth * 0.7),
          new THREE.MeshBasicMaterial({ color: 0x168cff })
        );
        roof.position.set(x, height + 0.07, z);
        buildingGroup.add(roof);

        // Window lights
        for (let i = 0; i < 3; i++) {
          const windowLight = new THREE.Mesh(
            new THREE.BoxGeometry(0.16, 0.65, 0.06),
            new THREE.MeshBasicMaterial({
              color: i % 2 === 0 ? 0x38bdf8 : 0x60a5fa,
            })
          );
          windowLight.position.set(
            x - 0.8 + i * 0.8,
            height * 0.55,
            z + depth / 2 + 0.04
          );
          buildingGroup.add(windowLight);
        }
      }
    }

    scene.add(buildingGroup);

    // Blue navigation route
    const routePoints = [
      new THREE.Vector3(-36, 0.25, 19),
      new THREE.Vector3(-19, 0.25, 19),
      new THREE.Vector3(-19, 0.25, 0),
      new THREE.Vector3(0, 0.25, 0),
      new THREE.Vector3(0, 0.25, -19),
      new THREE.Vector3(19, 0.25, -19),
      new THREE.Vector3(19, 0.25, -30),
    ];

    const routeCurve = new THREE.CatmullRomCurve3(routePoints);
    const routeGeometry = new THREE.TubeGeometry(
      routeCurve,
      150,
      0.22,
      10,
      false
    );

    const route = new THREE.Mesh(
      routeGeometry,
      new THREE.MeshBasicMaterial({ color: 0x168cff })
    );
    scene.add(route);

    const routeGlow = new THREE.Mesh(
      new THREE.TubeGeometry(routeCurve, 150, 0.55, 10, false),
      new THREE.MeshBasicMaterial({
        color: 0x087bff,
        transparent: true,
        opacity: 0.17,
      })
    );
    scene.add(routeGlow);

    // Destination marker
    const marker = new THREE.Group();

    const pin = new THREE.Mesh(
      new THREE.SphereGeometry(0.8, 24, 24),
      new THREE.MeshStandardMaterial({
        color: 0xff465d,
        emissive: 0xff163c,
        emissiveIntensity: 1.8,
      })
    );
    marker.add(pin);

    const markerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 1.35, 48),
      new THREE.MeshBasicMaterial({
        color: 0xff4664,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8,
      })
    );
    markerRing.rotation.x = -Math.PI / 2;
    markerRing.position.y = -0.65;
    marker.add(markerRing);

    marker.position.set(19, 2.2, -30);
    scene.add(marker);

    // Animated moving vehicles
    const vehicles: THREE.Mesh[] = [];

    for (let i = 0; i < 8; i++) {
      const vehicle = new THREE.Mesh(
        new THREE.BoxGeometry(0.65, 0.35, 1.1),
        new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? 0x38bdf8 : 0x8b5cf6,
          emissive: i % 2 === 0 ? 0x087bff : 0x4c1d95,
          emissiveIntensity: 1,
        })
      );
      vehicles.push(vehicle);
      scene.add(vehicle);
    }

    // Floating particles
    const particleGeometry = new THREE.BufferGeometry();
    const particlePositions = new Float32Array(240 * 3);

    for (let i = 0; i < 240; i++) {
      particlePositions[i * 3] = (Math.random() - 0.5) * 75;
      particlePositions[i * 3 + 1] = Math.random() * 22;
      particlePositions[i * 3 + 2] = (Math.random() - 0.5) * 75;
    }

    particleGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(particlePositions, 3)
    );

    const particles = new THREE.Points(
      particleGeometry,
      new THREE.PointsMaterial({
        color: 0x56c8ff,
        size: 0.12,
        transparent: true,
        opacity: 0.65,
      })
    );
    scene.add(particles);

    // Animation
    const clock = new THREE.Clock();
    let frameId = 0;
    let isVisible = true;

    const animate = () => {
      if (!isVisible) return;

      frameId = requestAnimationFrame(animate);
      const time = clock.getElapsedTime();

      camera.position.x = 28 + Math.sin(time * 0.12) * 2.5;
      camera.position.y = 27 + Math.sin(time * 0.2) * 0.8;
      camera.lookAt(0, 0, 0);

      marker.position.y = 2.2 + Math.sin(time * 2.2) * 0.25;
      marker.rotation.y = Math.sin(time * 0.6) * 0.2;
      markerRing.scale.setScalar(1 + Math.sin(time * 2.5) * 0.12);

      vehicles.forEach((vehicle, index) => {
        const progress = (time * 0.045 + index / vehicles.length) % 1;
        const point = routeCurve.getPoint(progress);
        vehicle.position.copy(point);
        vehicle.position.y = 0.55;
        vehicle.rotation.y = Math.atan2(
          routeCurve.getTangent(progress).x,
          routeCurve.getTangent(progress).z
        );
      });

      particles.rotation.y = time * 0.012;
      renderer.render(scene, camera);
    };

    const observer = new IntersectionObserver(([entry]) => {
      isVisible = entry.isIntersecting;
      if (isVisible) animate();
      else cancelAnimationFrame(frameId);
    });

    observer.observe(container);
    animate();

    const resizeObserver = new ResizeObserver(() => {
      if (!container.clientWidth || !container.clientHeight) return;

      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    });

    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();
      resizeObserver.disconnect();

      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
          object.geometry.dispose();

          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];

          materials.forEach((material) => material.dispose());
        }
      });

      renderer.dispose();

      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div className="city-canvas" ref={mountRef} />;
}

function App() {
  const [speaking, setSpeaking] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [mapPreview, setMapPreview] = useState(false);

  const openMap = () => {
    setMapPreview(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const welcomeVoice = () => {
    if (!("speechSynthesis" in window)) {
      alert("Voice assistance is not supported in this browser.");
      return;
    }

    window.speechSynthesis.cancel();

    const message = new SpeechSynthesisUtterance(
      "Welcome to Mappiq. Let's find your way."
    );

    message.rate = 0.92;
    message.pitch = 1.05;
    message.onstart = () => setSpeaking(true);
    message.onend = () => setSpeaking(false);
    message.onerror = () => setSpeaking(false);

    window.speechSynthesis.speak(message);
  };

  if (mapPreview) {
  return <MapPage />;
}

  return (
    <main>
      <div className="background-grid" />

      <header className="navbar">
        <a href="#home" className="brand">
          <span className="brand-symbol">M</span>
          <span>mappiq<span className="brand-dot">.</span></span>
        </a>

        <nav className={mobileMenu ? "nav-links open" : "nav-links"}>
          <a href="#home" onClick={() => setMobileMenu(false)}>Home</a>
          <a href="#features" onClick={() => setMobileMenu(false)}>Features</a>
          <a href="#about" onClick={() => setMobileMenu(false)}>About</a>
          <button className="nav-cta" onClick={openMap}>Get Started ↗</button>
        </nav>

        <button
          className="menu-button"
          onClick={() => setMobileMenu(!mobileMenu)}
          aria-label="Toggle menu"
        >
          {mobileMenu ? "✕" : "☰"}
        </button>
      </header>

      <section className="hero" id="home">
        <div className="hero-copy">
          <div className="status-pill">
            <span className="status-dot" />
            THE NEXT WAY TO NAVIGATE
          </div>

          <h1>
            Your world.
            <br />
            <span>Your way.</span>
          </h1>

          <p className="hero-description">
            Find your way with confidence. Discover smarter routes,
            clearer directions and a navigation experience built around you.
          </p>

          <div className="hero-actions">
            <button className="primary-button" onClick={openMap}>
              Your Personal Map <span>↗</span>
            </button>
            <a className="secondary-button" href="#features">
              Explore Mappiq <span>↓</span>
            </a>
          </div>

          <div className="voice-card">
            <div className="voice-icon">{speaking ? "♫" : "◖"}</div>
            <div className="voice-copy">
              <span>VOICE ASSISTANT</span>
              <strong>{speaking ? "Speaking to you..." : "Meet your travel companion"}</strong>
            </div>
            <button
              className={speaking ? "voice-button active" : "voice-button"}
              onClick={welcomeVoice}
            >
              {speaking ? "Speaking..." : "Let's Start"}
            </button>
          </div>

          <div className="hero-note">
            <span>✦</span> Every turn. The right way.
          </div>
        </div>

        <div className="hero-visual">
          <div className="visual-orbit orbit-one" />
          <div className="visual-orbit orbit-two" />

          <div className="map-label label-top">
            <span className="live-dot" />
            LIVE CITY PREVIEW
          </div>

          <div className="city-frame">
            <CityScene />
          </div>

          <div className="floating-card location-card">
            <span className="mini-icon blue">⌖</span>
            <div>
              <small>YOUR LOCATION</small>
              <strong>Right where you are</strong>
            </div>
            <span className="signal-bars">▂▄▆</span>
          </div>

          <div className="floating-card destination-card">
            <span className="mini-icon red">◆</span>
            <div>
              <small>DESTINATION</small>
              <strong>Your next stop</strong>
            </div>
            <span className="destination-arrow">↗</span>
          </div>

          <div className="distance-chip">
            <span>✦</span> A smarter way forward
          </div>
        </div>
      </section>

      <section className="features-section" id="features">
        <div className="section-heading">
          <span className="eyebrow">MADE FOR THE WAY YOU MOVE</span>
          <h2>Navigation, made <span>clearer.</span></h2>
          <p>Everything you need to feel more confident on every journey.</p>
        </div>

        <div className="feature-grid">
          <article className="feature-card">
            <div className="feature-icon blue-icon">⌖</div>
            <span className="feature-number">01 / LOCATION</span>
            <h3>Live Location</h3>
            <p>Know where you are with live location updates and a clear view of your surroundings.</p>
            <span className="feature-line" />
          </article>

          <article className="feature-card">
            <div className="feature-icon purple-icon">⌁</div>
            <span className="feature-number">02 / ROUTES</span>
            <h3>Smarter Routes</h3>
            <p>See your route clearly, follow the road and understand where your journey takes you.</p>
            <span className="feature-line" />
          </article>

          <article className="feature-card">
            <div className="feature-icon cyan-icon">♫</div>
            <span className="feature-number">03 / VOICE</span>
            <h3>Voice Guidance</h3>
            <p>Listen to helpful directions and keep your attention on the journey ahead.</p>
            <span className="feature-line" />
          </article>
        </div>
      </section>

      <section className="about-section" id="about">
        <div className="about-glow" />
        <span className="eyebrow">THE MAPPiq EXPERIENCE</span>
        <h2>Less confusion.<br /><span>More confidence.</span></h2>
        <p>
          We believe finding your way should feel simple.
          Mappiq is being built to make every journey easier to understand.
        </p>
        <button className="primary-button" onClick={openMap}>
          Start exploring <span>↗</span>
        </button>
      </section>

      <footer className="footer">
        <a href="#home" className="brand">
          <span className="brand-symbol">M</span>
          <span>mappiq<span className="brand-dot">.</span></span>
        </a>
        <p>Find your way. Feel the journey.</p>
        <span className="copyright">© {new Date().getFullYear()} Mappiq</span>
      </footer>
    </main>
  );
}

export default App;
