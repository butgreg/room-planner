export function Lights() {
  return (
    <>
      <hemisphereLight args={['#dfe6f0', '#1a1c1f', 0.9]} />
      <directionalLight position={[4, 8, 3]} intensity={0.6} />
    </>
  );
}
