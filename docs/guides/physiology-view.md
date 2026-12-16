# The Physiology View

The physiology view draws the workspace as physiology: cells, their membranes, the proteins in them and the compartments around them. It shows the same instances and connections as the diagram, so an edit in one shows in the other. Switch between them with **Diagram** / **Physiology** at the top right of the workspace.

> [!NOTE]
> The physiology view is a beta feature, marked **Beta** on its switch: its behaviour may change between releases.

![An epithelial cell with toy pools in the fluids and porters on its membranes](../assets/images/physiology-view.png){.align-center width="800px"}

## What Each Instance Is {#roles}

An instance on a [piece](#building) is what its site is:

| Site | Drawn as |
| :--- | :--- |
| **A stretch of membrane** or a fold | A membrane protein: a [skin](#skins) on that stretch |
| **A membrane** | The cell's outline, selectable apart from its inside |
| **A cell's inside** | The cell's inside (cytoplasm) |
| **A flux zone** or **state zone** | A process, such as glycolysis, drawn as its skin |
| **Any other compartment** | That compartment, such as a lumen or the interstitium |
| **A tube** | The flux through it, as a card in the tube or as its joint |

Moved to another site, it becomes what that site is.

A compartment, membrane or tube is its module: it is made with one, goes by that module's name, and is deleted with it. A cell is two of them, its inside and its membrane, each its own module.

An instance on no piece is drawn beside the pieces, as its module's annotations say: a protein in the tray on the left when its [Module kind](./annotation-coupling.md#annotations-tab) is **Transporter**, or its variables lie both inside and outside a cell; anything else as a card on the right, a process with its symbol. Drop it on a site to place it. The exception is a module whose kind is **Compartment**: there is never a compartment's module that is not a compartment, so one on no piece (added in the diagram, pasted, imported, or given that kind in the Annotations tab) becomes a compartment of its own, where its card would have been.

Double-click an instance to open its [Instance Editor](../reference/ui-overview.md#instance-editor). Right-click it for **Rename…**, which renames the instance as the diagram does (a name another instance has is refused), for **Connections**, which lists the instances it is coupled to and opens each coupling, or for **Apply Parameter Set**, which applies another of its math's [parameter sets](./use-with-circulatory-autogen.md#parameter-files) as the diagram's menu does. With **Settings ▸ Auto-plot selection** on, selecting an instance after a run plots what its annotations say matters: a protein's flows, a compartment's concentrations, a membrane's potential.

Dragging a structure moves all of it; dragging a part moves only that part:

- **Structures**: a cell (by its inside or its outline), an organelle, a compartment standing on its own and a flux zone move with everything in them, docked to them or joined to them by a tube (see [Moving and Resizing](#moving-pieces)).
- **Parts**: a protein (it snaps between slots, and can leave its cell), a process and a module outside any structure move alone.

**Delete** or **Backspace**, or **Delete** on an instance's menu, deletes the selected instances from the workspace with their connections, in one press. A selected compartment, membrane or tube goes with its module, and so does everything on it: the proteins on its membrane, the processes in its zones, the compartments docked to it and the tubes to it, with their modules. A membrane deleted alone leaves the compartment it enclosed; a membrane whose last compartment is deleted goes with it. When that takes more than was selected, PhLynx names it and asks once. Deleting a compartment's, membrane's or tube's module in the diagram does the same. With a protein selected, right-click one of its connections for **Delete Connection**.

Every edit in the view is one undo step, named in the undo notice.

## Building the View {#building}

The view is built from five **pieces**, each with **sites** to drop modules on. The library's **Build** tab lists them, and the templates made from them. Drag a piece or template onto the view, or click it and then click where it goes. While a piece is carried, what it would go on is outlined in green and a dashed preview shows where it would be drawn; the label by the pointer says what it would do, or, in red, why it can't go there. Each compartment, membrane and tube placed, alone or in a template, comes with a new, empty module named for it, for a library module to replace later; so does one any other edit leaves without a module, and one in a workspace saved without.

| Piece | Dropped | Sites |
| :--- | :--- | :--- |
| **Compartment** | By a membrane's side, docked against it inside or outside; in a compartment; or on its own | Its inside |
| **Membrane** | By a compartment's edge, round it and what tubes join it to (a new cell); or by the edge of a compartment in a compartment (an organelle). It always goes round a compartment, so it can't be dropped on its own: for a new cell, place a Compartment and drop a Membrane on it, or use the **Cell** template | The membrane, and each stretch of it a protein site |
| **Tube** | On a compartment, joined to the nearest other one within reach (see below): an open channel between two compartments enclosed by the same membrane, such as the segments of a rod; between two cells, a **Gap junction** (connexons where their membranes meet) or a **Bridge** (an open channel of cytoplasm across the gap, walled by membrane); a flow between any other two, such as free compartments, or a cell's inside and a compartment docked inside it or an organelle in it. Two cells apart always get a Bridge; for two that touch, which of the two is asked, unless **Remember this choice** is ticked or **Settings ▸ Physiological view ▸ A tube between two cells** says | One module, for the flux |
| **Fold** | By a membrane's side: an invagination such as a T-tubule. A side takes one fold: a second on the same side is refused | Protein slots down its walls |
| **Flux zone** | In a compartment | Process slots |
| **State zone** | In a compartment | Process slots, for state modules |

A flux zone and a state zone are placed, moved and resized alike; a state zone is tinted, with a solid outline. They differ in what their modules are connected to. A flux zone's modules are connected to its compartment's module. A state zone's are connected to it too, and to the membrane proteins its compartment meets: those on stretches of membrane and folds whose inner face the compartment is, connected from the protein into the zone, and those on the outer face of cells and organelles that stand in the compartment, connected from the zone into the protein. So a state zone in a cell's inside meets the proteins on the cell's membrane, and one in the fluid round a cell meets the same proteins from outside. A stretch against a compartment docked inside it, such as a cleft, meets that compartment, not the cell's inside past it. When modules are coupled by their annotations, a state zone's module stands for its compartment's state: a pool in it couples to those proteins as the compartment's own module would.

The Build tab's **Image** tile adds a picture to the view, only to look at: it has no sites, no module and no part in the model or a simulation. Drag it onto bare canvas, or click it and then click there, for a dashed placeholder; then click its **Choose picture…** button, or right-click it and choose **Choose Picture…**, to pick a PNG, JPEG, WebP or GIF picture from your computer. You can also drag a picture file from your computer straight onto bare canvas. An image can't be dropped on a compartment, cell, tube or another image. A big picture is shrunk as it is added. Once placed, drag it anywhere: it is drawn under every cell and compartment, and never moves or resizes them. Use its corner handle to resize it (it keeps its shape). Its right-click menu has **Choose Picture…** (or **Replace Picture…**) and, with a picture, **Opacity**. Its **Skin** submenu offers drawings made for images only (Heart, Red blood cell, Neuron, Blood vessel, and any you load), with **Fill** and **Strength** as for a compartment's skin; **Load SVG…** adds a drawing of your own to **My skins** for images. An image shows a picture or a skin, not both: choosing one takes the other's place, and **None** leaves the placeholder. Images are saved with the workspace, but a template can't hold them: **Save Pieces As Template File…** leaves them out.

Each stretch of a membrane that a compartment is docked to is a protein site of its own, so the proteins on it meet that compartment.

Every stretch of a new membrane takes proteins. To keep proteins to the walls that matter, as the templates do (the Cardiomyocyte's sarcolemma takes them only on its top, its SR only on its right and bottom), right-click the membrane's outline on a stretch and choose **Take No Proteins on "…"**, which names the stretch under the pointer: it then has no slot and takes no drop. A fold's walls work the same way, right-clicked by the fold. Right-click the same place and choose **Take Proteins on "…"** to switch it back on; **Stretches Taking No Proteins** on the same menu lists every stretch of that membrane switched off, so you can find them from anywhere on its outline. A stretch with proteins on it can't be switched off: move them off it, or remove them, first. Either is one step to undo. A stretch switched off is never joined to one that takes proteins, and keeps its setting as compartments docked beside it are slid, shortened or lengthened.

A tube dropped on a compartment flows from that compartment (its upstream end) to the nearest other compartment, measured from where you drop it to the other compartment's edge. A compartment already joined to others still counts. Only compartments within 480 units of the drop are in reach (about one and a half widths of a new cell); with none, the drop is refused. To join two compartments further apart, join it to a nearer one and drag its end grip to the one you want.

To build a cell in parts, such as a rod with an outer and an inner segment, place its compartments, join them with tubes, then drop one Membrane on one of them: it goes round them all, and their tubes become open channels. Do this before joining them to anything else, as a membrane can't go round a compartment joined to others outside it.

### Templates {#templates}

A template is a shortcut: placing one adds a copy of its pieces, which are then edited like any others. Pick one from the Build tab, or right-click the canvas and choose **Add Template**. A template from the Build tab that is dropped on a compartment goes inside that compartment, which grows to fit it. Dropped anywhere else, it goes on the canvas:

| Template | Holds |
| :--- | :--- |
| **Cell** | A plain cell to build on |
| **Epithelial cell** | A polarised cell between the apical fluid (lumen) and the basolateral fluid (interstitium), with the paracellular space beside it |
| **Two-cell epithelium** | Two neighbouring epithelial cells sharing the fluids, with the paracellular space between them |
| **Chemical synapse** | A presynaptic terminal above a postsynaptic cell, with the synaptic cleft between them |
| **Cardiomyocyte** | A muscle cell with a T-tubule, the sarcoplasmic reticulum and the dyadic cleft between them |
| **Rod photoreceptor** | An outer and an inner segment, each with its own artwork, joined by the connecting cilium, an open channel: the cell is drawn as two rounded bodies and a narrow channel between them, one membrane round all three |
| **Neuron** | A sympathetic neuron: its soma and a varicosity, each in its own membrane with a flux zone for ER Ca²⁺ release, joined by the axon, an open channel of cytoplasm walled by membrane |

### Placing Modules {#placing}

Drag a module from Available Modules, or an instance already in the view, onto a site: a compartment, a cell's inside, its membrane, a tube, or a slot on a stretch of membrane or in a flux zone. While you drag, the sites of the piece under the pointer are outlined, with the one the drop would take in green: the membrane as a striped band along the cell's outline, the cell's inside as a tint within it, and a stretch's slots on its proteins, with a **+** past the last for a new one. Dropping on a protein puts the module before it. An empty flux zone takes a drop anywhere in it; once it holds a process, drop on its row, as the rest of it is the cell's. The label by the pointer names the target, such as **Plasma membrane (membrane)** or **Epithelial cell (intracellular space)**. On a tube, drop the module on its middle, where its module is drawn. A compartment, membrane or tube is one module: a module dropped on it replaces the one it was, which is deleted from the diagram with its connections. **Replace module?** asks first, unless that one is still the new, empty module it came with. A module from Available Modules whose kind is **Compartment**, dropped off the pieces, makes a new compartment there with it as its module; one whose kind is **Membrane**, dropped on a compartment with no membrane, goes round it as its membrane, and can't be dropped off the pieces. A module dropped on a site is connected to the modules on the sites next to it, and those connections are drawn dashed until they carry couplings. Connections are drawn only for the selected instance. Moving it to another site, or off the pieces, takes away the connections its old place made; a connection you drew or edited by hand stays, and a notice names it. Placing and moving modules never changes their module configs, so it asks nothing about them; a drop takes the parameter set chosen on the module's library card.

To make a new module in place, right-click a slot on a stretch of membrane or in a flux zone and choose **New Module Here**: it is placed and connected as a dropped one would be, and its first save makes it a module of its own.

Right-click a protein or process to **Unbind** it: it is drawn beside the pieces, as its annotations say (see [What Each Instance Is](#roles)). A compartment's, membrane's or tube's module is that piece, so it is never unbound; dragged off its piece, it goes back. Dropping a module from Available Modules anywhere off the pieces puts it there as a card, unless it makes a piece (see above).

### Moving and Resizing {#moving-pieces}

- Drag a cell, organelle, free compartment, flux zone or image to move it. What is in it, docked to it or joined to it by a tube follows as you drag. A piece stays inside the one it stands in: dragged past its parent's right or bottom, the parent grows.
- Drag a compartment docked along part of one side to slide it along that side; the protein sites beside it make room.
- A compartment docked inside along a side (a microdomain), or outside along part of one, has a diamond grip at each end of its stretch. Drag one along the side to shorten or lengthen the compartment from that end. The membrane it leaves is a stretch of its own, which meets the cell's inside and whatever is outside: a protein dropped there joins those. The membrane it leaves joins the stretch of membrane beyond it, where that meets the same compartments. An end follows the pointer and never changes the cell's size: it stops where the stretch either side of it has no more room than it needs, for the proteins on it, for what stands in the compartment and for an empty stretch's drop slot, and short of the other end, at the next compartment docked on that side and face, at the side's end, and, inside, at a fold's mouth. Within the shortest stretch of one of those, with nothing on the membrane between, it snaps up to it, so no sliver of membrane is left; dragged back from there, it opens that shortest stretch at once. Sliding a microdomain along its side likewise stops where a stretch beside it has no more room than it needs. A cleft between a fold's wall and an organelle, such as the dyadic cleft, has the same grips at the ends of its stretch of the organelle's side: it covers the stretch you set there, whose proteins meet the cleft across the membrane, while the rest of the side is a stretch of its own whose proteins meet the cytoplasm round the organelle instead; the cleft is drawn where that stretch faces the fold's wall, and its start or end stops short of leaving the wall's reach. The Cardiomyocyte's SR is too short for two stretches, so its grips don't move until you make the SR taller with its corner handle. A gap between two cells has no such grips. A rod's two segments, docked along the top and the bottom together, share one grip at the boundary between them, which moves both, and the channel between them with it. A dropped microdomain takes the whole free stretch of the side, stopping at a fold's mouth; it can't be dropped on the mouth itself, or on a free stretch too short for it, and a fold can't be dropped where its mouth would cross a microdomain. Sliding a microdomain, or moving a fold along its side, stops where the two would meet.
- Hover over a cell, organelle, free compartment, flux zone or image for the resize handle at its bottom-right corner.
- A compartment docked along one side has a grip on its far edge. Drag it across the side to set how far the compartment reaches. Drag it onto another membrane's side or a fold to dock the compartment there too, so that it lies between the two: the green outline and the label by the pointer show what it would dock to. Another membrane's side must face the side the compartment is against. Only a compartment docked along one side can be docked somewhere else this way, so a compartment lies between two membranes or folds at most. A band out from several cells' sides, such as the fluid over a two-cell epithelium, or a compartment round its cell also has the grip, on its far edge out from its first side, but there it only sets how far the compartment reaches. A dyadic cleft between an organelle and a T-tubule is built this way: dock a compartment beside the organelle, then drag its far edge onto the T-tubule's wall. Between a fold and a side, or two sides that face each other, it is drawn as the gap between them.
- A gap between two cells, such as the paracellular space or a synaptic cleft, has a filled grip on the second cell's side, near the gap's lower or right end. Drag it to move that cell (the one to the right, or below) further away or nearer, with what is docked to it; the first cell stays where it is. The two come no closer than 24 pixels. Cells joined by gap junctions move together, so the gap between them has no such grip.
- A docked compartment grows to fit what is put in it, as a free one does. It reaches further from its membrane, and the cell it is against grows where the stretch it is docked to is too short. The reach you set with the grip is the least it reaches: dragged in closer than what stands in it needs, it stays as big as that needs. A compartment that lies between two membranes or a membrane and a fold, as a cleft does, or that runs round its cell, holds flux zones and no other pieces: the label by the pointer says so. A cleft makes room for its zones by pushing what it lies between apart: the further of two cells or organelles moves on, right or down, or the cell grows so that its membrane or fold lies further off; along its length, the organelle grows or the fold dips in deeper. A protein on a membrane facing a cleft, such as one on the junctional SR, stands beside the cleft, however the cells are moved, and a protein on a T-tubule with a cleft along it stands down the wall the cleft lies along, within it; the fold dips in deeper where the cleft is too short for them. Moved clear of each other, so there is no cleft between them, they stand along their side as any do. A compartment round its cell reaches further out from it, and its zones go above the cell (below it, where it doesn't run along the cell's top; one down the cell's sides only holds none).
- Drag a fold by the grip at its end, along its side and deeper or shallower; a tube by the grip above its module, to bend it; and a tube's end grip onto another compartment, to join it there. While you drag an end, the compartment it would join is outlined and the tube is drawn where it would run.
- Hold **Alt** (**Option** on a Mac) while dragging a tube, or the module drawn on it, to move its end nearer where you started the drag onto another compartment, as its end grip does. This works for every tube, including those whose ends touch and so have no grips.
- A tube flows from its upstream end to its downstream end, shown by faint chevrons along it. Its end grips say which end is which.
- Hold **Alt** (**Option** on a Mac) while dragging a compartment, cell, organelle or flux zone to lift it out of where it is. It stays put while you carry it, and the outline and the label by the pointer show where it would go: docked against the membrane side the pointer is by, standing in the compartment under the pointer, or out on the view. Let go with Alt still down to put it there; let go of Alt first to move it as a plain drag does. This is how a compartment already on the view is docked to a membrane, how a docked one is detached, even one along a whole side that a plain drag can't move, and how a cell is moved from one compartment to another.
  - What stands in the piece goes with it, and so does a compartment docked only to it. A compartment docked to something left behind as well stays against that.
  - Cells joined by gap junctions go together.
  - Modules stay on their pieces, and are coupled to their new neighbours. Tubes keep their ends, lose their bends, and carry what a new tube between those ends would.
  - A compartment that is part of the inside of a cell with no other inside, such as a rod's inner segment, stays where it is.

### Editing Pieces {#editing-pieces}

Right-click a piece for:

- **Rename…**: a compartment, membrane or tube is renamed as its module, so this renames the instance. A flux zone or image is renamed with **Rename Piece…**, and a fold with **Rename Piece…** on the grip at its end. A click on a piece's name renames it too; a press on the name that moves drags the piece instead.
- **Skin** and, on a cell, **Membrane Skin**: how the piece is drawn. See [Skins](#skins).
- **Fit to Contents**: shrinks a cell or compartment back to what its contents need, and keeps it that size. A cell or compartment is drawn at least as big as you made it, and bigger while its contents need more: one that grew to hold a child dragged past its edge goes back when the child is moved back in.
- **Reverse Flow**: swaps a tube's upstream and downstream ends, and remakes the connections placement made to them the other way. It is also on the tube's module.
- **Straighten Tube**: takes a tube's bend away.
- **Detach**: on a compartment docked to one membrane side or fold, takes it off, leaving it standing where it is, clear of the membrane: as big as it was seen to be, without the strip that ran in under the membrane's rounded corners. Docking and detaching it again doesn't make it bigger.
- **Detach From**: on a compartment docked to more than one membrane side or fold, takes it off one of them, leaving it against the rest, or off **All of Them**.
- **Move Out of…**: on a compartment, cell or organelle standing in a compartment, stands it beside that one instead.
- **Remove**: a piece and its module, with what can't stand without it, such as the fluids docked to a membrane, and the modules on all of it, as **Delete** does. On a cell, choose the whole cell or its membrane alone, which leaves its inside where it was; folds, flux zones and tubes on it are listed too. When other pieces or modules go along, PhLynx names them and asks first.

### My Templates {#my-templates}

**Load file…** at the end of the Build tab's templates, or **Add Template ▸ Load Template File…**, adds a template file (`.pieces.json`) to **My Templates**, which this browser keeps, and places it. A file that is too large, isn't JSON or isn't a valid template is refused with the reasons. **Add Template ▸ Save My Template As File…** saves one of yours as a file, and **Remove from My Templates** removes one. **Save Pieces As Template File…** on the canvas right-click menu saves every piece of the view as a template file. The pieces a workspace is built from, and its skins, are saved with it, so it opens anywhere.

## Skins {#skins}

Proteins, processes, compartments and membranes are each drawn with a skin. Each is offered only the skins that suit what it is:

| What | Skins |
| :--- | :--- |
| Membrane protein | Symporter, antiporter, uniporter, pump, channel, receptor, generic |
| Process | Myofilament, mitochondrion, process, or none (a plain card) |
| A cell's inside, an organelle's inside, a compartment within a cell, a space outside cells | None, or SVG artwork, such as the rod's segments |
| Cell membrane | Lipid bilayer, plain wall |
| Organelle membrane | Lipid bilayer, double membrane, plain wall |
| A tube's joint, where its two ends touch | Conduit: narrowing vessel. Gap junction: connexon pair. Bridge or diffusion: open way, dashed way |

PhLynx picks a skin from the annotations: a module's GO terms (`bqbiol:isVersionOf`), or a compartment's term. A skin is chosen only for what it suits: a protein is never drawn as a mitochondrion. In the menus, the skins that match the annotations come first.

To choose another:

- Right-click a protein or process and choose **Skin**.
- Right-click a cell and choose **Skin** for its inside, or **Membrane Skin** for its membrane. Right-click a compartment and choose **Skin**.
- Right-click a tube's joint, or the module drawn as it, and choose **Skin**. A conduit between compartments apart is drawn as a vessel along its whole way, whatever its skin.
- Or select things of one kind and pick a tile under **Skin** in the Properties panel.

For artwork, **Fill** and **Strength** set how it is drawn, and **Load SVG…** adds a drawing of your own to the **My skins** library and uses it. A process in a flux zone always has a skin: with none chosen, it is drawn as the generic process.

**Skin Libraries ▸ Load Skin Library…** (canvas right-click) adds a [skin library file](../reference/file-types.md#skin-files) (`.skins.json`). Its skins then appear in the menus of what they suit. Loaded libraries, **My skins** among them, can be saved again as files or removed. The skins a workspace uses are saved with it, so it opens anywhere, and image export includes them.

## Species Mode {#species-mode}

Species mode shows, in each compartment, a token for each annotated species, and the paths those species take through the proteins between compartments. Turn it on with the **Show species** button in the view's controls, or **Species Mode ▸ Show Species** on the canvas right-click menu. The view opens with species mode as you last left it.

- Click a token to focus that species in that compartment: its paths are highlighted, other species are set back, and after a run its amount and the flows into it are plotted. Click the canvas to clear the focus.
- Drag a token along its row to reorder the tokens in its compartment; a token cannot leave its compartment. The order is saved with the workspace and each reorder is one undo step. Dependence links meet their protein in the order of their tokens; paths stay under the arrows on the protein's skin. Right-click the compartment and choose **Reset Species Order** to go back to the automatic order.
- A protein that only reads a compartment's amount of a species, with no flow of it coupled there, is linked to its token by a faint dashed line ending in an open circle, as SBGN draws modulation. Only coupled, annotated ports are drawn; nothing is guessed.
- **Species Mode ▸ Coupled Species** shows only species whose quantities are coupled; **Species with Fluxes** shows only those with at least one path through a protein, so a held reservoir a protein only reads is hidden; **All Annotated Species** shows every species the annotations name. A focused species stays shown in **Species with Fluxes** until the focus is cleared.

## Exporting an Image {#export-image}

**Export image of the physiological view** (picture icon in the view's controls) saves the view as PNG or SVG, as set in [Settings ▸ Image export](../reference/ui-overview.md#settings).
