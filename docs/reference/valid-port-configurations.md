# Port Logic

When you draw a connection, PhLynx **couples** the ports of the two instances that share a label and have compatible types, as Circulatory Autogen does. The couplings are stored on the connection and used on export. [Annotated](../guides/annotation-coupling.md#annotated-ports) ports have no label: they couple by meaning and place instead.

## Port types {#port-types}

| Source port (arrow tail) | Couples with target port (arrow head) |
| :--- | :--- |
| **Output** (O) | Input, General |
| **General** (G) | Input, General |

An Input port never starts a coupling and an Output port never ends one. Input/Output are Circulatory Autogen's Entrance/Exit. A **Basicport** takes one connection as a source and one as a target, so a General Basicport can pass a chain through; a [Multiport](#multiports) takes several.

## Which ports a connection couples {#port-choice}

Each label the two instances share couples **once** on a connection:

- **Source side:** the first free port of the label, Output ports before General ones.
- **Target side:** the first free port of the label, Input ports before General ones. When the target has two or more Input Basicports of the label, its inputs take them in order: the second instance connected into it with a port of the label takes the second. In a Circulatory Autogen array, the order is the target's `inp_instances`; in PhLynx, the order the connections were made.
- A port the [Connections dialog](#connections-dialog) moved a coupling to stays chosen.
- When both chosen ports are Multiports, every Multiport of that label and type on each side couples, so a Sum adds up each of them. Circulatory Autogen does this only when the extra Multiports are on the source side.
- A label with no free port on a side couples nothing on that connection.
- A Circulatory Autogen array can name the labels a connection couples, `{"name": "heart", "port_types": ["vessel_port"]}` in place of `"heart"` in `inp_instances` or `out_instances`. The connection then couples only those, and keeps to them when you edit its instances. Coupling another label in the [Connections dialog](#connections-dialog) adds it.

An Input or General port marked **Only port** (Circulatory Autogen's `only_one_port`) ends the connection's couplings: once a coupling ends at it, the connection couples no further labels. Labels are taken in the source's order, those of its Output ports first. Set it with the stop button in the Instance Editor's **Mode** column.

A port's type only decides which ports may couple across an arrow, and whether Circulatory Autogen export lists it as an entrance or an exit. It doesn't decide which instance computes a variable: the math does.

## Problems PhLynx reports {#problems}

PhLynx names what Circulatory Autogen would stop on, in its words where it has them:

- **Loading a module array or CellML connections:** an input or output that isn't defined; two instances whose `inp_instances` and `out_instances` disagree (a terminal may leave itself out of its output's `inp_instances`, but PhLynx then leaves that connection out); two instances with no matching port; `port_types` that differ between a connection's two sides (the connection is left out) or that the instances don't share; a Basicport asked for a second connection. A connection with no couplings is left out, and a label with no free port is left out of its connection. The problems stay on screen until you close them.
- **Drawing a connection** that couples no ports: the connection is kept and drawn as uncoupled, and PhLynx says so. Pair its ports in the [Connections dialog](#connections-dialog), or remove it.
- **Exporting or simulating:** a Basicport coupled by two connections in the same role stops the export or simulation, naming the instances. Make it a Multiport, or move one coupling to another port. Circulatory Autogen export also refuses a connection that couples no ports.

Circulatory Autogen export lists each instance's outputs, and its inputs, in the order of the ports they couple, so Circulatory Autogen gives each connection the ports PhLynx stored. Where a connection leaves out a label both instances have, the export names the ones it couples as `port_types`, which needs a version of Circulatory Autogen that reads them; every other connection is a plain name.

## How variables pair {#variable-pairing}

A coupling joins its ports' variables **by position**: the first with the first, the second with the second. Names don't have to match, but the order does. Coupling soma_SN's `VI_port` (`V, I_out`) to axon_SN's `VI_port` (`V_in, I`) joins `V` to `V_in` and `I_out` to `I`.

In the exported CellML, each pair of plain variables is made equivalent: the two names become one shared variable. Multiport [Sum and Multiply](#multiports) variables add equations instead.

- If plain ports list different numbers of variables, only as many pairs as the shorter list has are joined; the extra variables are left unconnected.
- Ports with any Sum or Multiply variable need the same number of variables on both sides, or export fails.

## Ports that take several connections {#multiports}

Use a Multiport where one port meets several neighbours, such as a vessel junction.

1. Open the instance's **Ports** tab in the [Instance Editor](./ui-overview.md#instance-editor), or double-click a connection to open the [Connections dialog](#connections-dialog).
2. On the port's row, click the Basicport button (tooltip **Basicport: takes one connection**; in the Instance Editor it is in the **Mode** column) so its tooltip reads **Multiport: takes several connections**. Every variable starts as **True**.
3. Click a variable's chip to cycle it through **True**, **Sum** and **Multiply**; when a port has more variables than fit, the rest are under its **+N** chip. A Multiply chip shows its factor after the **×**, starting at 1; click the factor to type another.
4. Click **Apply** (Instance Editor) or **Done** (Connections dialog).

| Type | Chip key | Meaning | Typical use |
| :--- | :--- | :--- | :--- |
| **True** | Shared | A plain link, equivalent to the paired variable on every connection. The name comes from Circulatory Autogen's `multi_port: True`. | Pressure at a junction |
| **Sum** | Summed | This variable equals the sum, over every connection, of the neighbour's paired variable. With nothing connected it is 0, whatever its value. | Total flow into a junction |
| **Multiply** | Multiplied | The neighbour's paired variable receives this variable times the factor. | Scaling a flow, e.g. by the number of parallel vessels |

Export refuses a pair that is Sum on both ends or Multiply on both ends. A variable can sum through more than one of its instance's ports: every connected Sum port contributes to the same total.

## Connections dialog {#connections-dialog}

![Connections dialog](../assets/images/connections-dialog.png){.align-center width="800px"}

Double-click a connection to open **Connections**, where each port shows as Connected, Taken (by another connection) or Available. Drag between ports with the same label and compatible types to couple them, or drop onto **Add Port** to create a matching port. Click **Done** to save or **Cancel** to discard.

The dialog shows the couplings export applies. **Done** with no edits closes without an undo step; if those couplings differ from the ones stored on the connection (for example in an older save), it first asks whether to replace the stored ones (**Stored couplings differ**). Annotated ports show their meaning as chips and can't be edited here; see [Annotated Ports](../guides/annotation-coupling.md#annotated-ports).

A Basicport takes one coupling. If you couple one that is already coupled, here or on another connection (Taken), PhLynx asks **Port already connected**:

- **Replace** removes the port's other coupling.
- **Swap** (offered when you drag an existing coupling to a new port) gives the other coupling the port you moved away from.
- **Cancel** leaves both as they were.

A Multiport used by another connection can still be coupled here, with no prompt.

> [!IMPORTANT]
> A connection with no couplings is drawn as uncoupled, and Circulatory Autogen export refuses it: pair its ports here, or remove it.
