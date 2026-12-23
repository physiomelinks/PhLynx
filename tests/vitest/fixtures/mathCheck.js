/** The library units the decay math below can use: per_second, ms and per_ms. */
export const UNITS = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="units">
  <units name="per_second"><unit units="second" exponent="-1"/></units>
  <units name="ms"><unit units="second" prefix="milli"/></units>
  <units name="per_ms"><unit units="ms" exponent="-1"/></units>
</model>`

/** dx/dt = k*x, as the library keeps math: no values and no units of its own. */
export const decay = (kUnits) => `<model xmlns="http://www.cellml.org/cellml/2.0#" name="PhLynxComponent">
  <component name="decay">
    <variable name="t" units="second" interface="public_and_private"/>
    <variable name="x" units="metre" interface="public_and_private"/>
    <variable name="k" units="${kUnits}" interface="public_and_private"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/>
        <apply><diff/><bvar><ci>t</ci></bvar><ci>x</ci></apply>
        <apply><times/><ci>k</ci><ci>x</ci></apply>
      </apply>
    </math>
  </component>
</model>`
