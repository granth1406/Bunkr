import * as THREE from 'https://unpkg.com/three@0.139.2/build/three.module.js';

class ParticleBackground {
    constructor() {
        this.particleCount = 90;
        // Instrument grain: faint dots drifting behind the panel, no links.
        this.drawLinks = false;
        this.maxLinkDistance = 10;
        this.particles = [];
        this.links = [];
        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
        this.renderer = new THREE.WebGLRenderer({ 
            alpha: true,
            antialias: true 
        });
        this.mouse = new THREE.Vector2();
        this.raycaster = new THREE.Raycaster();
        this.clock = new THREE.Clock();
        
        // One palette, one grain colour: the page is dark only.
        this.grainColor = new THREE.Color(0xa8bfcd);

        this.geometries = new Set();
        this.materials = new Set();
        this.lineMaterials = new Set();
        this.lineGeometries = new Set();
        this.isDestroyed = false;
        
        this.init();
    }

    init() {
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.renderer.domElement.style.position = 'fixed';
        this.renderer.domElement.style.top = '0';
        this.renderer.domElement.style.left = '0';
        this.renderer.domElement.style.zIndex = '0';
        this.renderer.domElement.style.pointerEvents = 'none';
        document.body.prepend(this.renderer.domElement);

        this.camera.position.z = 30;

        this.createParticles();
        
        window.addEventListener('resize', () => this.onWindowResize());
        window.addEventListener('mousemove', (e) => this.onMouseMove(e));
        
        this.animate();
    }

    createParticles() {
        const particleGeometry = new THREE.BufferGeometry();
        this.geometries.add(particleGeometry);
        const positions = new Float32Array(this.particleCount * 3);
        const velocities = [];

        for (let i = 0; i < this.particleCount; i++) {
            positions[i * 3] = (Math.random() - 0.5) * 50;
            positions[i * 3 + 1] = (Math.random() - 0.5) * 50;
            positions[i * 3 + 2] = (Math.random() - 0.5) * 50;

            velocities.push({
                x: (Math.random() - 0.5) * 0.1,
                y: (Math.random() - 0.5) * 0.1,
                z: (Math.random() - 0.5) * 0.1
            });
        }

        particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

        const particleMaterial = new THREE.PointsMaterial({
            color: this.grainColor,
            size: 0.15,
            map: this.dotTexture(),
            transparent: true,
            opacity: 0.2,
            depthWrite: false
        });
        this.materials.add(particleMaterial);

        this.particles = new THREE.Points(particleGeometry, particleMaterial);
        this.scene.add(this.particles);
        this.velocities = velocities;
    }

    dotTexture() {
        // Soft round dot, drawn once, so points are grain and not squares.
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const ctx = canvas.getContext('2d');
        const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 64, 64);
        const texture = new THREE.CanvasTexture(canvas);
        texture.needsUpdate = true;
        return texture;
    }

    updateParticles() {
        if (this.isDestroyed) return;

        const positions = this.particles.geometry.attributes.position.array;
        const maxDistance = this.maxLinkDistance;

        this.links.forEach(line => {
            this.scene.remove(line);
            if (line.geometry) {
                this.lineGeometries.delete(line.geometry);
                line.geometry.dispose();
            }
            if (line.material) {
                this.lineMaterials.delete(line.material);
                line.material.dispose();
            }
        });
        this.links = [];

        for (let i = 0; i < this.particleCount; i++) {
            positions[i * 3] += this.velocities[i].x;
            positions[i * 3 + 1] += this.velocities[i].y;
            positions[i * 3 + 2] += this.velocities[i].z;

            if (Math.abs(positions[i * 3]) > 25) this.velocities[i].x *= -1;
            if (Math.abs(positions[i * 3 + 1]) > 25) this.velocities[i].y *= -1;
            if (Math.abs(positions[i * 3 + 2]) > 25) this.velocities[i].z *= -1;
        }

        if (!this.drawLinks) {
            this.particles.geometry.attributes.position.needsUpdate = true;
            return;
        }

        for (let i = 0; i < this.particleCount; i++) {
            const p1 = new THREE.Vector3(
                positions[i * 3],
                positions[i * 3 + 1],
                positions[i * 3 + 2]
            );

            for (let j = i + 1; j < this.particleCount; j++) {
                const p2 = new THREE.Vector3(
                    positions[j * 3],
                    positions[j * 3 + 1],
                    positions[j * 3 + 2]
                );

                const distance = p1.distanceTo(p2);

                if (distance < maxDistance) {
                    const lineGeometry = new THREE.BufferGeometry().setFromPoints([p1, p2]);
                    this.lineGeometries.add(lineGeometry);
                    
                    const lineMaterial = new THREE.LineBasicMaterial({ 
                        color: this.particles.material.color,
                        transparent: true,
                        opacity: (1 - distance / maxDistance) * 0.4
                    });
                    this.lineMaterials.add(lineMaterial);
                    
                    const line = new THREE.Line(lineGeometry, lineMaterial);
                    this.scene.add(line);
                    this.links.push(line);
                }
            }
        }

        this.particles.geometry.attributes.position.needsUpdate = true;
    }

    onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }

    onMouseMove(event) {
        this.mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
        this.mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
        
        this.scene.rotation.y = this.mouse.x * 0.1;
        this.scene.rotation.x = this.mouse.y * 0.1;
    }

    cleanup() {
        this.isDestroyed = true;

        if (this.animationFrameId) {
            cancelAnimationFrame(this.animationFrameId);
            this.animationFrameId = null;
        }

        window.removeEventListener('resize', this.onWindowResize.bind(this));
        window.removeEventListener('mousemove', this.onMouseMove.bind(this));

        if (this.particles) {
            if (this.particles.geometry) {
                this.particles.geometry.dispose();
            }
            if (this.particles.material) {
                this.particles.material.dispose();
            }
        }

        this.lineGeometries.forEach(geometry => {
            geometry.dispose();
        });
        this.lineMaterials.forEach(material => {
            material.dispose();
        });

        this.links = [];
        this.velocities = [];
        this.geometries.clear();
        this.materials.clear();
        this.lineGeometries.clear();
        this.lineMaterials.clear();

        while(this.scene.children.length > 0) { 
            const object = this.scene.children[0];
            this.scene.remove(object);
        }

        if (this.renderer) {
            this.renderer.dispose();
            const canvas = this.renderer.domElement;
            if (canvas && canvas.parentNode) {
                canvas.parentNode.removeChild(canvas);
            }
        }

        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.particles = null;
    }

    animate() {
        if (this.isDestroyed) return;
        
        this.animationFrameId = requestAnimationFrame(() => this.animate());
        this.updateParticles();
        this.renderer.render(this.scene, this.camera);
    }
}

let background = null;
try {
    background = new ParticleBackground();
} catch (error) {
    // No WebGL: the page still works, it just runs without the particle layer.
    background = null;
}

export default background;