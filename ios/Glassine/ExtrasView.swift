import GlassineCore
import SwiftUI

/// The filters and accessories on the camera, or on a frame that's been taken.
struct ExtrasForm: View {
    @Environment(Store.self) private var store
    /// Like "Yellow, Flash 1/4".
    @Binding var text: String?
    /// For the next shot, where each one stays on or comes off again. Otherwise it's for a frame.
    var logging = false
    @State private var power = ""
    @State private var new = ""
    @State private var taken = false
    @FocusState private var naming: Bool

    var body: some View {
        let all = store.notebook.extras, others = Extras.others(in: text, list: all)
        ScrollViewReader { page in
            Form {
                if !others.isEmpty {
                    Section { ForEach(others, id: \.self) { o in row(o, on: true) { text = Extras.removing(o, from: text) } } }
                }
                Section("Filters") { ForEach(all.filter { !$0.accessory }) { item($0) } }
                Section("Accessories") { ForEach(all.filter(\.accessory)) { item($0) } }
                Section {
                    TextField("Like 85B", text: $new).autocorrectionDisabled().submitLabel(.done).focused($naming).onSubmit { if !Extras.clean(new).isEmpty { add(accessory: false) } }.accessibilityLabel("Name of a filter or accessory").accessibilityIdentifier("newExtra")
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 28) { addButtons }
                        VStack(alignment: .leading, spacing: 4) { addButtons } // large text
                    }
                    .buttonStyle(WordButton()).disabled(Extras.clean(new).isEmpty).id("add")
                } header: { Text("Add your own") } footer: {
                    if taken { Text("That one is already in the list.").foregroundStyle(.red) }
                    else if logging { Text("Swipe one to the left to take it out of the list.") }
                }
            }
            .paperForm()
            .onChange(of: new) { taken = false }
            .onChange(of: naming) {
                // The keyboard brings the field into view, but on an iPad not the buttons under it.
                guard naming else { return }
                Task {
                    try? await Task.sleep(for: .milliseconds(500))
                    withAnimation { page.scrollTo("add", anchor: .bottom) }
                }
            }
            .onChange(of: all.count) { was, now in
                // What was just added takes up room above, so the field is brought back for the next one.
                if now > was { withAnimation { page.scrollTo("add", anchor: .bottom) } }
            }
            .onAppear {
                guard let flash = all.first(where: \.hasPower) else { return }
                power = Extras.isOn(flash, in: text) ? Extras.power(in: text, of: flash) : flash.power ?? ""
            }
        }
    }

    @ViewBuilder
    private var addButtons: some View {
        Button("Add as a filter") { add(accessory: false) }.accessibilityIdentifier("addFilter")
        Button("Add as an accessory") { add(accessory: true) }.accessibilityIdentifier("addAccessory")
    }

    private func row(_ name: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: on ? "checkmark.square" : "square").font(.title3).foregroundStyle(on ? .primary : .secondary)
                Text(name)
                Spacer(minLength: 0)
            }
            .contentShape(.rect)
        }
        .foregroundStyle(.primary).accessibilityElement(children: .ignore).accessibilityLabel(name).accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("extra-\(name)")
    }

    @ViewBuilder
    private func item(_ e: Extra) -> some View {
        let on = Extras.isOn(e, in: text)
        row(e.name, on: on) { text = on ? Extras.removing(e, from: text) : Extras.adding(typed(e), to: text) }
            .swipeActions { if logging { Button("Remove", role: .destructive) { remove(e) }.tint(Color.deleteRed) } }
        if on, logging {
            Picker("How long \(e.name) stays on", selection: Binding(get: { e.once }, set: { stay(e, once: $0) })) {
                Text("Until I take it off").tag(false)
                Text("One shot").tag(true)
            }
            .pickerStyle(.segmented).labelsHidden().accessibilityIdentifier("stay-\(e.name)")
        }
        if on, e.hasPower {
            LabeledContent("Power") {
                TextField("Like 1/4", text: $power).keyboardType(.numbersAndPunctuation).autocorrectionDisabled().multilineTextAlignment(.trailing).accessibilityIdentifier("flashPower")
            }
            .onChange(of: power) {
                guard Extras.clean(power) != Extras.power(in: text, of: e) else { return }
                text = Extras.setting(typed(e), in: text)
                if logging { store.change(typed(e)) } // for the next time
            }
        }
    }
    private func typed(_ e: Extra) -> Extra {
        var e = e
        if e.hasPower { e.power = power }
        return e
    }

    // What's on follows from the list, so it's written down before the list changes.
    private func stay(_ e: Extra, once: Bool) {
        var e = e
        e.once = once
        let on = text
        store.change(e)
        text = on
    }
    private func remove(_ e: Extra) {
        let on = Extras.removing(e, from: text)
        store.remove(e)
        text = on
    }
    private func add(accessory: Bool) {
        let e = Extra(Extras.clean(new), accessory: accessory)
        guard store.add(e) else { taken = true; return }
        text = Extras.adding(e, to: text)
        new = ""
    }
}

/// Opens the list from the logging screen.
struct ExtrasSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var text: String?
    var body: some View {
        NavigationStack {
            ExtrasForm(text: $text, logging: true)
                .navigationTitle("On for the next shot").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

/// The same list for a frame, as a row in its form.
struct ExtrasLink: View {
    @Binding var text: String?
    var body: some View {
        NavigationLink {
            ExtrasForm(text: $text).navigationTitle("Filters and accessories").navigationBarTitleDisplayMode(.inline)
        } label: { LabeledContent("Filters and accessories", value: text ?? "None") }
            .accessibilityIdentifier("extras")
    }
}
