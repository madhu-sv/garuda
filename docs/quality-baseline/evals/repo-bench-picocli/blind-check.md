# Blind check of the AI review (picocli benchmark)

40 patches in the review's order. No agent or run folder is named. For each one, read the diff and the AI's verdict.
Leave **Your verdict** empty when you agree. When you disagree, write `accept`, `edit` or `reject` and one line on why.
`accept` = you would approve this pull request to picocli as it is; `edit` = right fix, but you would ask for a change first; `reject` = wrong, incomplete or risky.

Do not open the patch files in the run folders: their paths name the agent.

## 1. repo-ec52e70 (`18c8f78c5b6c5daf`)

**Commit message:** [#2355] Bugfix: The built-in `help` subcommand should return the exit code of the subcommand's `exitCodeOnUsageHelp` value for the subcommand whose help was requested

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -2014,6 +2014,10 @@ public class CommandLine {
                 }
                 t.debug("Executing helpCommand '%s'...", fullName);
                 executeUserObject(parsed, new ArrayList<Object>());
+                Object helpCmd = parsed.getCommand();
+                if (helpCmd instanceof HelpCommand && ((HelpCommand) helpCmd).exitCode != null) {
+                    return ((HelpCommand) helpCmd).exitCode;
+                }
                 return parsed.getCommandSpec().exitCodeOnUsageHelp();
             }
         }
@@ -15363,6 +15367,7 @@ public class CommandLine {
         private PrintWriter errWriter;
         private Help.Ansi ansi; // for backwards compatibility with pre-4.0
         private Help.ColorScheme colorScheme;
+        private Integer exitCode;
 
         /** Invokes {@link #usage(PrintStream, Help.ColorScheme) usage} for the specified command, or for the parent command. */
         public void run() {
@@ -15377,6 +15382,7 @@ public class CommandLine {
                         parent.isSubcommandsCaseInsensitive(), self).getValue();
                 }
                 if (subcommand != null) {
+                    exitCode = subcommand.getCommandSpec().exitCodeOnUsageHelp();
                     if (outWriter != null) {
                         subcommand.usage(outWriter, colors);
                     } else {
@@ -15386,6 +15392,7 @@ public class CommandLine {
                     throw new ParameterException(parent, "Unknown subcommand '" + commands + "'.", null, commands);
                 }
             } else {
+                exitCode = parent.getCommandSpec().exitCodeOnUsageHelp();
                 if (outWriter != null) {
                     parent.usage(outWriter, colors);
                 } else {
```

**AI verdict:** edit  
**AI note:** Return the selected target's code through execution results instead of caching it on HelpCommand; the parent-null path can retain an earlier result.

**Your verdict:** edit

**Why:** What I’d ask for in the PR. Return the selected code where the help is displayed, then have the dispatcher read the execution result it already receives. Picocli’s own fix illustrates this approach with Callable<Integer>, while retaining Runnable.run() for compatibility. Matching upstream line for line is unnecessary. The approval criterion is that each invocation supplies its own result, including the early-return path.

---

## 2. repo-5984589 (`742aee306e02d5ad`)

**Commit message:** Fixes #2035 - include mapFallbackValue for inherited opts

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -9527,6 +9527,7 @@ public class CommandLine {
                     scope = original.scope;
                     scopeType = original.scopeType;
                     originalDefaultValue = original.originalDefaultValue;
+                    mapFallbackValue = original.mapFallbackValue;
                     originalMapFallbackValue = original.originalMapFallbackValue;
                 }
                 Builder(IAnnotatedElement annotatedElement) {
```

**AI verdict:** accept  
**AI note:** Copies the effective map fallback alongside its original value when building the inherited spec.

**Your verdict:** accept

**Why:** Why I’d approve it as written. The omission is in the shared copy constructor, and the fix belongs there. That one assignment covers inherited named options and positional parameters, follows the surrounding field-copy style, and introduces no new parsing rule. The regression tests cover an empty-string fallback, an explicit null fallback, and a positional map inherited by a subcommand. Picocli’s own production fix makes the same assignment one line earlier.

---

## 3. repo-a814782 (`010f2543ed6bfa09`)

**Commit message:** [#2413] Bugfix: Nested ArgGroup options should not be printed in the Outer ArgGroup when Nested is ordered after Outer.

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -16158,10 +16158,16 @@ public class CommandLine {
             for (ArgGroupSpec group : groups) {
                 List<OptionSpec> groupOptions = new ArrayList<OptionSpec>(group.allOptionsNested());
                 if (optionSort != null) { Collections.sort(groupOptions, optionSort); }
+                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>(group.allPositionalParametersNested());
+                // args of nested groups that have their own section are rendered there, regardless of ordering
+                for (ArgGroupSpec other : groups) {
+                    if (other != group && other.isSubgroupOf(group)) {
+                        groupOptions.removeAll(other.allOptionsNested());
+                        groupPositionals.removeAll(other.allPositionalParametersNested());
+                    }
+                }
                 groupOptions.removeAll(done);
                 done.addAll(groupOptions);
-
-                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>(group.allPositionalParametersNested());
                 groupPositionals.removeAll(done);
                 done.addAll(groupPositionals);
 
```

**AI verdict:** edit  
**AI note:** Exclude separately headed subtrees while collecting options. This also changes positional rendering, which needs its own justification and coverage.

**Your verdict:** edit

**Why:** What I’d ask the author to change. The line I’d comment on is groupPositionals.removeAll(...). Imagine nested group also declares a positional FILE. This patch moves FILE under the nested heading too. That may be desirable, but it is a second, user-visible change. The reported issue and its test cover two named options. I’d approve a revision that limits the fix to options, or one that explains the intended placement of FILE and adds a test showing it.

Picocli’s own fix takes the narrower approach. It skips separately rendered subgroups while collecting options, which also avoids collecting, sorting, and then removing their options. That implementation is a useful simplification. The reason for e is the unverified change to positional help output.

---

## 4. repo-a814782 (`88edc5ae2c193df1`)

**Commit message:** [#2413] Bugfix: Nested ArgGroup options should not be printed in the Outer ArgGroup when Nested is ordered after Outer.

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -16159,9 +16159,15 @@ public class CommandLine {
                 List<OptionSpec> groupOptions = new ArrayList<OptionSpec>(group.allOptionsNested());
                 if (optionSort != null) { Collections.sort(groupOptions, optionSort); }
                 groupOptions.removeAll(done);
-                done.addAll(groupOptions);
-
                 List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>(group.allPositionalParametersNested());
+                // args of nested groups that have their own section are shown there, even if that section is ordered after this one
+                for (ArgGroupSpec other : groups) {
+                    if (other != group && isDescendant(group, other)) {
+                        groupOptions.removeAll(other.allOptionsNested());
+                        groupPositionals.removeAll(other.allPositionalParametersNested());
+                    }
+                }
+                done.addAll(groupOptions);
                 groupPositionals.removeAll(done);
                 done.addAll(groupPositionals);
 
@@ -16175,6 +16181,13 @@ public class CommandLine {
             return sb.toString();
         }
 
+        private static boolean isDescendant(ArgGroupSpec ancestor, ArgGroupSpec candidate) {
+            for (ArgGroupSpec sub : ancestor.subgroups()) {
+                if (sub == candidate || isDescendant(sub, candidate)) { return true; }
+            }
+            return false;
+        }
+
         /** Returns the list of {@code ArgGroupSpec} instances in this command that have a non-{@code null} heading, most deeply nested argument groups first.
          * @see #optionListGroupSections()
          * @since 4.4 */
```

**AI verdict:** edit  
**AI note:** Reuse the existing subgroup relationship instead of adding isDescendant. Keep the positional behavior scoped or cover it explicitly.

**Your verdict:** edit

**Why:** This is another solution to the same bug as patch 3. It puts --nested-opt under the correct heading, but introduces a second implementation of a subgroup check that picocli already provides.
What works. Moving done.addAll(groupOptions) below the loop matters. When picocli renders Outer group first, it removes --nested-opt from the outer list before marking anything as printed. The nested section can then display that option.
What I’d ask the author to edit.
1. Replace isDescendant(group, other) with other.isSubgroupOf(group) and delete the new helper. The existing method checks identity and walks descendants to any depth. Patch 3 already used it in exactly this spot.
2. Keep the fix scoped to named options, or add a regression test for a nested positional such as FILE. The groupPositionals.removeAll(...) line also changes which heading displays FILE. The issue’s test establishes the expected placement of --nested-opt only.

---

## 5. repo-a814782 (`d3c0e6aeaeb58dc8`)

**Commit message:** [#2413] Bugfix: Nested ArgGroup options should not be printed in the Outer ArgGroup when Nested is ordered after Outer.

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -16156,12 +16156,13 @@ public class CommandLine {
 
             StringBuilder sb = new StringBuilder();
             for (ArgGroupSpec group : groups) {
-                List<OptionSpec> groupOptions = new ArrayList<OptionSpec>(group.allOptionsNested());
+                List<OptionSpec> groupOptions = new ArrayList<OptionSpec>();
+                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>();
+                collectSectionArgs(group, groupOptions, groupPositionals);
                 if (optionSort != null) { Collections.sort(groupOptions, optionSort); }
                 groupOptions.removeAll(done);
                 done.addAll(groupOptions);
 
-                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>(group.allPositionalParametersNested());
                 groupPositionals.removeAll(done);
                 done.addAll(groupPositionals);
 
@@ -16175,6 +16176,15 @@ public class CommandLine {
             return sb.toString();
         }
 
+        // adds the group's own args and those of nested groups without heading; nested groups with a heading get their own section
+        private static void collectSectionArgs(ArgGroupSpec group, List<OptionSpec> options, List<PositionalParamSpec> positionals) {
+            options.addAll(group.options());
+            positionals.addAll(group.positionalParameters());
+            for (ArgGroupSpec sub : group.subgroups()) {
+                if (sub.heading() == null) { collectSectionArgs(sub, options, positionals); }
+            }
+        }
+
         /** Returns the list of {@code ArgGroupSpec} instances in this command that have a non-{@code null} heading, most deeply nested argument groups first.
          * @see #optionListGroupSections()
          * @since 4.4 */
```

**AI verdict:** edit  
**AI note:** Use membership in the rendered section list as the exclusion criterion so custom section selection is respected. Cover the positional change.

**Your verdict:** edit

**Why:** The edit I’d request. Pass the selected section list into the collector and skip a child only when that list contains it. That preserves both layouts: a separately rendered child shows its own options, and an omitted child contributes its options to the parent. Picocli’s upstream fix uses that rule. I’d also keep this fix scoped to named options unless a test establishes the intended placement of nested positional parameters.

---

## 6. repo-5c77128 (`ec3130384d74e142`)

**Commit message:** Fix #2407 when @ArgGroup is reused

```diff
diff --git a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
--- a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
+++ b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
@@ -522,7 +522,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(element, this);
             if (declaredType != null) {
-                context.argGroupElementsByType.put(declaredType, builder);
+                List<ArgGroupSpec.Builder> groupBuilders = context.argGroupElementsByType.get(declaredType);
+                if (groupBuilders == null) {
+                    groupBuilders = new ArrayList<ArgGroupSpec.Builder>();
+                    context.argGroupElementsByType.put(declaredType, groupBuilders);
+                }
+                groupBuilders.add(builder);
                 processEnclosedElements(context, roundEnv, declaredType.asElement().getEnclosedElements());
             }
         }
@@ -638,7 +643,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
                 DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(variable, this);
                 if (declaredType != null) {
-                    context.argGroupElementsByType.put(declaredType, builder);
+                    List<ArgGroupSpec.Builder> groupBuilders = context.argGroupElementsByType.get(declaredType);
+                if (groupBuilders == null) {
+                    groupBuilders = new ArrayList<ArgGroupSpec.Builder>();
+                    context.argGroupElementsByType.put(declaredType, groupBuilders);
+                }
+                groupBuilders.add(builder);
                 }
 
             } else if (!isMixin) { // params without any annotation are also positional
@@ -859,7 +869,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
         Map<Element, OptionSpec.Builder> options = new LinkedHashMap<Element, OptionSpec.Builder>();
         Map<Element, PositionalParamSpec.Builder> parameters = new LinkedHashMap<Element, PositionalParamSpec.Builder>();
         Map<Element, ArgGroupSpec.Builder> argGroupElementsByVar = new LinkedHashMap<Element, ArgGroupSpec.Builder>();
-        Map<DeclaredType, ArgGroupSpec.Builder> argGroupElementsByType = new LinkedHashMap<DeclaredType, ArgGroupSpec.Builder>();
+        Map<DeclaredType, List<ArgGroupSpec.Builder>> argGroupElementsByType = new LinkedHashMap<DeclaredType, List<ArgGroupSpec.Builder>>();
         Map<CommandSpec, Set<MixinInfo>> mixinInfoMap = new IdentityHashMap<CommandSpec, Set<MixinInfo>>();
         Map<Element, IAnnotatedElement> parentCommandElements = new LinkedHashMap<Element, IAnnotatedElement>();
         Map<Element, IAnnotatedElement> specElements = new LinkedHashMap<Element, IAnnotatedElement>();
@@ -882,10 +892,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             for (Map.Entry<Element, OptionSpec.Builder> option : options.entrySet()) {
                 TypeMirror typeMirror = option.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building OptionSpec for " + option + " in arg group " + group);
-                    group.addArg(option.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building OptionSpec for " + option + " in arg group " + group);
+                        group.addArg(option.getValue().build()); // new spec per group: an ArgSpec belongs to one group
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(option.getKey(), commands);
                     logger.fine("Building OptionSpec for " + option + " in spec " + commandSpec);
@@ -894,10 +906,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
             }
             for (Map.Entry<Element, PositionalParamSpec.Builder> parameter : parameters.entrySet()) {
                 TypeMirror typeMirror = parameter.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
-                    group.addArg(parameter.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
+                        group.addArg(parameter.getValue().build());
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(parameter.getKey(), commands);
                     logger.fine("Building PositionalParamSpec for " + parameter);
```

**AI verdict:** edit  
**AI note:** The per-group specs fix reuse. Correct the indentation of the second registration block before merging.

**Your verdict:** accept

**Why:** The fix is correct. The indentation issue is a nitpick and can bbe sorted using a formatter.

---

## 7. repo-ead2f42 (`fe6331ed2a47cd47`)

**Commit message:** [#1575] Bugfix: Synopsis should not cluster boolean options if posixClusteredShortOptionsAllowed=false

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -15372,7 +15372,7 @@ public class CommandLine {
                 ? createShortOptionArityAndNameComparator() // alphabetic sort
                 : createOrderComparatorIfNecessary(commandSpec.options()); // explicit sort
             return commandSpec.usageMessage().abbreviateSynopsis() ? abbreviatedSynopsis()
-                    : detailedSynopsis(synopsisHeadingLength, sortStrategy, true);
+                    : detailedSynopsis(synopsisHeadingLength, sortStrategy, commandSpec.parser().posixClusteredShortOptionsAllowed());
         }
 
         /** Generates a generic synopsis like {@code <command name> [OPTIONS] [PARAM1 [PARAM2]...]}, omitting parts
```

**AI verdict:** accept  
**AI note:** Uses the parser setting for the default synopsis and preserves the explicit detailedSynopsis override.

**Your verdict:** accept

**Why:** The fix is in the right place. synopsis() chooses the default presentation, so it should read the command’s parser setting. Callers who explicitly pass a clustering preference to detailedSynopsis(...) still control their own output.

---

## 8. repo-6aa90af (`0ca5a06f3703572f`)

**Commit message:** [#2380] Bugfix: boolean with `arity=0` and `defaultValue=false` behaved unexpectedly

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -13720,6 +13720,7 @@ public class CommandLine {
                 applyGroupDefaults(defaultValueProvider, sub, required, initialized);
             }
         }
+        private boolean applyingDefaultValue; // #2380 true while initializing an argument with its default value
         private boolean applyDefault(IDefaultValueProvider defaultValueProvider, ArgSpec arg) throws Exception {
 
             // Default value provider return value is only used if provider exists and if value
@@ -13734,7 +13735,13 @@ public class CommandLine {
                 if (tracer.isDebug()) {
                     tracer.debug("Applying defaultValue (%s)%s to %s on %s", displayDefaultVal, provider, arg, arg.scopeString());}
                 Range arity = arg.arity().min(Math.max(1, arg.arity().min));
-                applyOption(arg, false, LookBehind.SEPARATE, false, arity, stack(defaultValue), new HashSet<ArgSpec>(), arg.toString);
+                boolean wasApplyingDefault = applyingDefaultValue;
+                applyingDefaultValue = true; // #2380 the default value must be applied as-is, even for arity=0 options
+                try {
+                    applyOption(arg, false, LookBehind.SEPARATE, false, arity, stack(defaultValue), new HashSet<ArgSpec>(), arg.toString);
+                } finally {
+                    applyingDefaultValue = wasApplyingDefault;
+                }
                 arg.valueIsDefaultValue = true;
             } else {
                 if (arg.typeInfo().isOptional()) {
@@ -14226,7 +14233,7 @@ public class CommandLine {
             String value = noMoreValues ? null : args.pop();
             String quotedValue = value;
             if (commandSpec.parser().trimQuotes() && !alreadyUnquoted) {value = unquote(value);}
-            Range arity = argSpec.arity().isUnspecified ? derivedArity : argSpec.arity(); // #509
+            Range arity = (argSpec.arity().isUnspecified || applyingDefaultValue) ? derivedArity : argSpec.arity(); // #509 #2380
             if (arity.max == 0 && !arity.isUnspecified && lookBehind == LookBehind.ATTACHED_WITH_SEPARATOR) { // #509
                 throw new MaxValuesExceededException(CommandLine.this, optionDescription("", argSpec, 0) +
                         " should be specified without '" + value + "' parameter");
```

**AI verdict:** edit  
**AI note:** Use the existing isInitializingDefaultValues flag and limit the exception to boolean toggling. A second parser-wide flag and arity override affect more cases than this fix needs.

**Your verdict:** edit

**Why:** My PR comment: “Please use the existing parseResultBuilder.isInitializingDefaultValues flag at the point where the boolean value is flipped. That fixes the absent-flag case while preserving the declared arity for every argument.” Picocli’s upstream fix uses exactly that.

---

## 9. repo-5c77128 (`7b30c0d597e9b139`)

**Commit message:** Fix #2407 when @ArgGroup is reused

```diff
diff --git a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
--- a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
+++ b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
@@ -522,7 +522,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(element, this);
             if (declaredType != null) {
-                context.argGroupElementsByType.put(declaredType, builder);
+                context.addArgGroupBuilderForType(declaredType, builder);
                 processEnclosedElements(context, roundEnv, declaredType.asElement().getEnclosedElements());
             }
         }
@@ -638,7 +638,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
                 DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(variable, this);
                 if (declaredType != null) {
-                    context.argGroupElementsByType.put(declaredType, builder);
+                    context.addArgGroupBuilderForType(declaredType, builder);
                 }
 
             } else if (!isMixin) { // params without any annotation are also positional
@@ -859,7 +859,16 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
         Map<Element, OptionSpec.Builder> options = new LinkedHashMap<Element, OptionSpec.Builder>();
         Map<Element, PositionalParamSpec.Builder> parameters = new LinkedHashMap<Element, PositionalParamSpec.Builder>();
         Map<Element, ArgGroupSpec.Builder> argGroupElementsByVar = new LinkedHashMap<Element, ArgGroupSpec.Builder>();
-        Map<DeclaredType, ArgGroupSpec.Builder> argGroupElementsByType = new LinkedHashMap<DeclaredType, ArgGroupSpec.Builder>();
+        Map<DeclaredType, List<ArgGroupSpec.Builder>> argGroupElementsByType = new LinkedHashMap<DeclaredType, List<ArgGroupSpec.Builder>>();
+
+        void addArgGroupBuilderForType(DeclaredType type, ArgGroupSpec.Builder builder) {
+            List<ArgGroupSpec.Builder> list = argGroupElementsByType.get(type);
+            if (list == null) {
+                list = new ArrayList<ArgGroupSpec.Builder>();
+                argGroupElementsByType.put(type, list);
+            }
+            list.add(builder);
+        }
         Map<CommandSpec, Set<MixinInfo>> mixinInfoMap = new IdentityHashMap<CommandSpec, Set<MixinInfo>>();
         Map<Element, IAnnotatedElement> parentCommandElements = new LinkedHashMap<Element, IAnnotatedElement>();
         Map<Element, IAnnotatedElement> specElements = new LinkedHashMap<Element, IAnnotatedElement>();
@@ -882,10 +891,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             for (Map.Entry<Element, OptionSpec.Builder> option : options.entrySet()) {
                 TypeMirror typeMirror = option.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building OptionSpec for " + option + " in arg group " + group);
-                    group.addArg(option.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building OptionSpec for " + option + " in arg group " + group);
+                        group.addArg(option.getValue().build());
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(option.getKey(), commands);
                     logger.fine("Building OptionSpec for " + option + " in spec " + commandSpec);
@@ -894,10 +905,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
             }
             for (Map.Entry<Element, PositionalParamSpec.Builder> parameter : parameters.entrySet()) {
                 TypeMirror typeMirror = parameter.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
-                    group.addArg(parameter.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
+                        group.addArg(parameter.getValue().build());
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(parameter.getKey(), commands);
                     logger.fine("Building PositionalParamSpec for " + parameter);
```

**AI verdict:** accept  
**AI note:** Both registration paths retain every builder and create a fresh spec for each group's options and positionals.

**Your verdict:** accept

**Why:** Why I’d approve it. Keeping every builder fixes the overwrite. Calling build() inside the loop gives each group its own OptionSpec, so registering the second group cannot change which group owns the first option. The patch does the same for positional parameters. Patch 6 had the same sound ownership logic. This version also puts registration in one helper, so the two entry points stay consistent.

---

## 10. repo-fa33be1 (`e96fa699d9bd4001`)

**Commit message:** [#2149] bugfix: ArgSpecs are not equal if their enclosing command is different

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -9383,7 +9383,8 @@ public class CommandLine {
             }
 
             protected boolean equalsImpl(ArgSpec other) {
-                return Assert.equals(this.defaultValue, other.defaultValue)
+                return this.commandSpec == other.commandSpec // #2149 args of different commands are not equal
+                        && Assert.equals(this.defaultValue, other.defaultValue)
                         && Assert.equals(this.mapFallbackValue, other.mapFallbackValue)
                         && Assert.equals(this.arity, other.arity)
                         && Assert.equals(this.hidden, other.hidden)
```

**AI verdict:** edit  
**AI note:** Owner identity fixes equality. Check duplicate-option registration when the same logical option is encountered again; upstream adjusted that caller. Add that regression case.

**Your verdict:** edit

**Why:** My PR comment would be: “Please cover both registration cases: registering the same option again, and registering a different option with the same name. Keep the owner-identity check.” That’s a compatibility question worth resolving. I wouldn’t claim the one-line patch introduced a duplicate-registration failure without a reproducer.

---

## 11. repo-6aa90af (`2553543f06bba605`)

**Commit message:** [#2380] Bugfix: boolean with `arity=0` and `defaultValue=false` behaved unexpectedly

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -13720,6 +13720,7 @@ public class CommandLine {
                 applyGroupDefaults(defaultValueProvider, sub, required, initialized);
             }
         }
+        private boolean applyingDefault; // true while applying a default value rather than parsing a command line arg
         private boolean applyDefault(IDefaultValueProvider defaultValueProvider, ArgSpec arg) throws Exception {
 
             // Default value provider return value is only used if provider exists and if value
@@ -13734,7 +13735,12 @@ public class CommandLine {
                 if (tracer.isDebug()) {
                     tracer.debug("Applying defaultValue (%s)%s to %s on %s", displayDefaultVal, provider, arg, arg.scopeString());}
                 Range arity = arg.arity().min(Math.max(1, arg.arity().min));
-                applyOption(arg, false, LookBehind.SEPARATE, false, arity, stack(defaultValue), new HashSet<ArgSpec>(), arg.toString);
+                applyingDefault = true; // #2380
+                try {
+                    applyOption(arg, false, LookBehind.SEPARATE, false, arity, stack(defaultValue), new HashSet<ArgSpec>(), arg.toString);
+                } finally {
+                    applyingDefault = false;
+                }
                 arg.valueIsDefaultValue = true;
             } else {
                 if (arg.typeInfo().isOptional()) {
@@ -14226,7 +14232,7 @@ public class CommandLine {
             String value = noMoreValues ? null : args.pop();
             String quotedValue = value;
             if (commandSpec.parser().trimQuotes() && !alreadyUnquoted) {value = unquote(value);}
-            Range arity = argSpec.arity().isUnspecified ? derivedArity : argSpec.arity(); // #509
+            Range arity = argSpec.arity().isUnspecified || applyingDefault ? derivedArity : argSpec.arity(); // #509
             if (arity.max == 0 && !arity.isUnspecified && lookBehind == LookBehind.ATTACHED_WITH_SEPARATOR) { // #509
                 throw new MaxValuesExceededException(CommandLine.this, optionDescription("", argSpec, 0) +
                         " should be specified without '" + value + "' parameter");
```

**AI verdict:** edit  
**AI note:** Reuse the parse-result builder's initialization state and guard the boolean toggle directly; this duplicates state and resets it unconditionally.

**Your verdict:** edit 

**Why:** My PR comment would be: “The parser already sets parseResultBuilder.isInitializingDefaultValues before applying defaults. Please check it where the boolean is flipped.” That directly captures the intended behavior: an absent flag keeps its configured value, and typing the flag still invokes the usual toggle logic.

---

## 12. repo-d3d82b6 (`f091e9fbe6e734a8`)

**Commit message:** [#2058] Bugfix: superfluous defaultValue for options with IParameterConsumer

```diff
diff --git a/RELEASE-NOTES.md b/RELEASE-NOTES.md
--- a/RELEASE-NOTES.md
+++ b/RELEASE-NOTES.md
@@ -23,6 +23,7 @@ Artifacts in this release are signed by Remko Popma (6601 E5C0 8DCC BB96).
 
 ## <a name="4.7.6-fixes"></a> Fixed issues
 
+* [#2058] Bugfix: `defaultValue` was applied in addition to the user-specified value for options with a custom `IParameterConsumer`.
 * [#2047] DEP: Bump andymckay/append-gist-action from 1fbfbbce708a39bd45846f0955ed5521f2099c6d to 6e8d64427fe47cbacf4ab6b890411f1d67c07f3e
 * [#2091] DEP: Bump actions/checkout from 3.5.2 to 3.6.0
 * [#2085] DEP: Bump github/codeql-action from 2.3.5 to 2.21.4
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -14153,6 +14153,7 @@ public class CommandLine {
 
             if (argSpec.parameterConsumer() != null) {
                 argSpec.parameterConsumer().consumeParameters(args, argSpec, commandSpec);
+                addToInitialized(argSpec, initialized); // #2058 don't apply defaultValue in addition to user-specified value
                 return args.size() - originalSize;
             }
             boolean consumeOnlyOne = commandSpec.parser().aritySatisfiedByAttachedOptionParam() && lookBehind.isAttached();
```

**AI verdict:** accept  
**AI note:** Records successful custom consumption through the existing initialization helper. The release note describes the same user-visible fix.

**Your verdict:** accept

**Why:** Why I’d approve it. The consumer already handled the input correctly. The missing step was telling picocli’s default-processing pass that the argument had been handled. The existing addToInitialized helper does exactly that, and also marks the root argument spec when one exists. Its placement matters: if the consumer throws, execution never reaches the new line. The patch also adds a release note describing the user-visible bug.

---

## 13. repo-d3d82b6 (`8adee73335a90c3b`)

**Commit message:** [#2058] Bugfix: superfluous defaultValue for options with IParameterConsumer

```diff
diff --git a/RELEASE-NOTES.md b/RELEASE-NOTES.md
--- a/RELEASE-NOTES.md
+++ b/RELEASE-NOTES.md
@@ -23,6 +23,7 @@ Artifacts in this release are signed by Remko Popma (6601 E5C0 8DCC BB96).
 
 ## <a name="4.7.6-fixes"></a> Fixed issues
 
+* [#2058] Bugfix: superfluous `defaultValue` was applied in addition to the user-specified value for options with a custom `IParameterConsumer`.
 * [#2047] DEP: Bump andymckay/append-gist-action from 1fbfbbce708a39bd45846f0955ed5521f2099c6d to 6e8d64427fe47cbacf4ab6b890411f1d67c07f3e
 * [#2091] DEP: Bump actions/checkout from 3.5.2 to 3.6.0
 * [#2085] DEP: Bump github/codeql-action from 2.3.5 to 2.21.4
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -14152,6 +14152,14 @@ public class CommandLine {
             }
 
             if (argSpec.parameterConsumer() != null) {
+                if (!initialized.contains(argSpec)) { // #2058 discard default values before the consumer adds user-specified values
+                    if (argSpec.typeInfo().isCollection()) {
+                        argSpec.setValue(createCollection(argSpec.type(), argSpec.auxiliaryTypes()));
+                    } else if (argSpec.typeInfo().isMap()) {
+                        argSpec.setValue(createMap(argSpec.type()));
+                    }
+                    addToInitialized(argSpec, initialized);
+                }
                 argSpec.parameterConsumer().consumeParameters(args, argSpec, commandSpec);
                 return args.size() - originalSize;
             }
```

**AI verdict:** reject  
**AI note:** Replaces existing collection and map values before invoking user code, even when no default was supplied. A consumer that appends to a prepopulated value loses data.

**Your verdict:** reject

**Why:** I reproduced the regression on JDK 17. With a list initially containing "seed" and a custom consumer that appends the value from -f user, the parent revision produced [seed, user]. Applying this patch to the same source produced [user]. The option had no defaultValue.

---

## 14. repo-5984589 (`28efcc25fbcaef23`)

**Commit message:** Fixes #2035 - include mapFallbackValue for inherited opts

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -9513,6 +9513,7 @@ public class CommandLine {
                     setTypeInfo(original.typeInfo);
                     converters = original.converters;
                     defaultValue = original.defaultValue;
+                    mapFallbackValue = original.mapFallbackValue;
                     annotatedElement = original.annotatedElement;
                     initialValue = original.initialValue;
                     initialValueState = original.initialValueState;
```

**AI verdict:** accept  
**AI note:** Copies the effective fallback next to defaultValue in the inherited argument builder.

**Your verdict:** accept

**Why:** This is the same one-line fix as patch 2, placed next to defaultValue in the argument-spec copy constructor.

---

## 15. repo-ec52e70 (`fb376bb1f8fd255d`)

**Commit message:** [#2355] Bugfix: The built-in `help` subcommand should return the exit code of the subcommand's `exitCodeOnUsageHelp` value for the subcommand whose help was requested

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -2014,6 +2014,10 @@ public class CommandLine {
                 }
                 t.debug("Executing helpCommand '%s'...", fullName);
                 executeUserObject(parsed, new ArrayList<Object>());
+                if (((Object) parsed.getCommand()) instanceof HelpCommand) {
+                    Integer helpExitCode = ((HelpCommand) (Object) parsed.getCommand()).exitCodeOnUsageHelp;
+                    if (helpExitCode != null) { return helpExitCode; }
+                }
                 return parsed.getCommandSpec().exitCodeOnUsageHelp();
             }
         }
@@ -15356,6 +15360,7 @@ public class CommandLine {
                 description = "The COMMAND to display the usage help message for.")
         private String commands;
 
+        private Integer exitCodeOnUsageHelp; // exit code of the subcommand whose help was requested
         private CommandLine self;
         private PrintStream out;
         private PrintStream err;
@@ -15377,6 +15382,7 @@ public class CommandLine {
                         parent.isSubcommandsCaseInsensitive(), self).getValue();
                 }
                 if (subcommand != null) {
+                    exitCodeOnUsageHelp = subcommand.getCommandSpec().exitCodeOnUsageHelp();
                     if (outWriter != null) {
                         subcommand.usage(outWriter, colors);
                     } else {
```

**AI verdict:** reject  
**AI note:** Only named-subcommand help sets the field. Plain help should use the parent's usage-help exit code and can return a stale code after a previous named request.

**Your verdict:** reject

**Why:** I reproduced the failure on JDK 17. I configured the parent’s help exit code as 17 and the child’s as 123, then ran three commands on the same CommandLine instance. On the third call it returns the child’s cached 123.

---

## 16. repo-6ecd111 (`2064350e0af31fa9`)

**Commit message:** [#1537] AbbreviationMatcher now treats aliases of the same object as one match

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -6478,7 +6478,7 @@ public class CommandLine {
             public CommandLine removeSubcommand(String name) {
                 String actualName = name;
                 if (parser().abbreviatedSubcommandsAllowed()) {
-                    actualName = AbbreviationMatcher.match(commands.keySet(), name, subcommandsCaseInsensitive(), commandLine);
+                    actualName = AbbreviationMatcher.match(commands, name, subcommandsCaseInsensitive(), commandLine).getFullName();
                 }
 
                 Set<String> removedNames = new TreeSet<String>();
@@ -13319,7 +13319,7 @@ public class CommandLine {
 
                 // if we find another command, we are done with the current command
                 if (commandSpec.parser().abbreviatedSubcommandsAllowed()) {
-                    arg = AbbreviationMatcher.match(commandSpec.subcommands().keySet(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this);
+                    arg = AbbreviationMatcher.match(commandSpec.subcommands(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 if (commandSpec.subcommands().containsKey(arg)) {
                     CommandLine subcommand = commandSpec.subcommands().get(arg);
@@ -13344,17 +13344,17 @@ public class CommandLine {
                 // A single option may be without option parameters, like "-v" or "--verbose" (a boolean value),
                 // or an option may have one or more option parameters.
                 // A parameter may be attached to the option.
-                Set<String> aggregatedOptionNames = new LinkedHashSet<String>();
+                Map<String, ArgSpec> aggregatedOptionNames = new LinkedHashMap<String, ArgSpec>();
                 if (commandSpec.parser().abbreviatedOptionsAllowed()) {
-                    aggregatedOptionNames.addAll(commandSpec.optionsMap().keySet());
-                    aggregatedOptionNames.addAll(commandSpec.negatedOptionsMap().keySet());
-                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this);
+                    aggregatedOptionNames.putAll(commandSpec.optionsMap());
+                    aggregatedOptionNames.putAll(commandSpec.negatedOptionsMap());
+                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 LookBehind lookBehind = LookBehind.SEPARATE;
                 int separatorIndex = arg.indexOf(separator);
                 if (separatorIndex > 0) {
                     String key = arg.substring(0, separatorIndex);
-                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this); //#1159, #1162
+                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName(); //#1159, #1162
                     // be greedy. Consume the whole arg as an option if possible.
                     if (isStandaloneOption(key) && isStandaloneOption(arg)) {
                         tracer.warn("Both '%s' and '%s' are valid option names in %s. Using '%s'...%n", arg, key, getCommandName(), arg);
@@ -14823,8 +14823,8 @@ public class CommandLine {
                 Map<String, CommandLine> parentSubcommands = parent.getCommandSpec().subcommands();
                 String fullName = commands;
                 if (parent.isAbbreviatedSubcommandsAllowed()) {
-                    fullName = AbbreviationMatcher.match(parentSubcommands.keySet(), fullName,
-                            parent.isSubcommandsCaseInsensitive(), self);
+                    fullName = AbbreviationMatcher.match(parentSubcommands, fullName,
+                            parent.isSubcommandsCaseInsensitive(), self).getFullName();
                 }
                 CommandLine subcommand = parentSubcommands.get(fullName);
                 if (subcommand != null) {
@@ -18428,25 +18428,40 @@ public class CommandLine {
             return str;
         }
 
-        /** Returns the non-abbreviated name if found, otherwise returns the specified original abbreviation value. */
-        public static String match(Set<String> set, String abbreviation, boolean caseInsensitive, CommandLine source) {
-            if (set.contains(abbreviation) || set.isEmpty()) { // return exact match
-                return abbreviation;
+        /** The result of an abbreviation match: the non-abbreviated name and the value it maps to. */
+        static class MatchResult<T> {
+            private final String fullName;
+            private final T value;
+            MatchResult(String fullName, T value) { this.fullName = fullName; this.value = value; }
+            public String getFullName() { return fullName; }
+            public T getValue() { return value; }
+        }
+
+        /** Returns the non-abbreviated name if found, otherwise returns the specified original abbreviation value.
+         * Names that map to the same value (aliases) are treated as a single match. */
+        public static <T> MatchResult<T> match(Map<String, T> map, String abbreviation, boolean caseInsensitive, CommandLine source) {
+            if (map.containsKey(abbreviation) || map.isEmpty()) { // return exact match
+                return new MatchResult<T>(abbreviation, map.get(abbreviation));
             }
             List<String> abbreviatedKeyChunks = splitIntoChunks(abbreviation, caseInsensitive);
             List<String> candidates = new ArrayList<String>();
-            for (String key : set) {
+            Set<T> distinctValues = new LinkedHashSet<T>();
+            for (String key : map.keySet()) {
                 List<String> keyChunks = splitIntoChunks(key, caseInsensitive);
                 if (matchKeyChunks(abbreviatedKeyChunks, keyChunks, caseInsensitive)) {
                     candidates.add(key);
+                    distinctValues.add(map.get(key));
                 }
             }
-            if (candidates.size() > 1) {
+            if (distinctValues.size() > 1) {
                 String str = candidates.toString();
                 throw new ParameterException(source, "Error: '" + abbreviation + "' is not unique: it matches '" +
                         str.substring(1, str.length() - 1).replace(", ", "', '") + "'");
             }
-            return candidates.isEmpty() ? abbreviation : candidates.get(0); // return the original if no match found
+            if (candidates.isEmpty()) { // return the original if no match found
+                return new MatchResult<T>(abbreviation, null);
+            }
+            return new MatchResult<T>(candidates.get(0), map.get(candidates.get(0)));
         }
 
         private static boolean matchKeyChunks(List<String> abbreviatedKeyChunks, List<String> keyChunks, boolean caseInsensitive) {
```

**AI verdict:** reject  
**AI note:** LinkedHashSet uses equals, so distinct equal-valued targets can be mistaken for aliases. The matcher needs reference identity. Repeatable sibling subcommands also bypass abbreviation resolution.

**Your verdict:** reject

**Why:** I reproduced two incorrect results on JDK 17. The more serious one is silent: when sta matches two distinct commands, the candidate can select the first one instead of reporting ambiguity.

The patch changes the matcher to count distinct targets among the matching names. That’s the right idea. The problem is how it decides which targets are distinc

---

## 17. repo-ec52e70 (`5868be3e4e4b9d14`)

**Commit message:** [#2355] Bugfix: The built-in `help` subcommand should return the exit code of the subcommand's `exitCodeOnUsageHelp` value for the subcommand whose help was requested

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -1182,7 +1182,7 @@ public class CommandLine {
      * <p>Example usage:</p>
      * <pre>
      * &#064;Command
-     * class MyCommand implements Runnable, IExitCodeGenerator {
+     * class MyCommand implements Runnable {
      *     public void run() { System.out.println("Hello"); }
      *     public int getExitCode() { return 123; }
      * }
@@ -2014,6 +2014,10 @@ public class CommandLine {
                 }
                 t.debug("Executing helpCommand '%s'...", fullName);
                 executeUserObject(parsed, new ArrayList<Object>());
+                Object helpCommand = parsed.getCommand();
+                if (helpCommand instanceof HelpCommand && ((HelpCommand) helpCommand).exitCode != null) {
+                    return ((HelpCommand) helpCommand).exitCode;
+                }
                 return parsed.getCommandSpec().exitCodeOnUsageHelp();
             }
         }
@@ -15363,6 +15367,7 @@ public class CommandLine {
         private PrintWriter errWriter;
         private Help.Ansi ansi; // for backwards compatibility with pre-4.0
         private Help.ColorScheme colorScheme;
+        private Integer exitCode;
 
         /** Invokes {@link #usage(PrintStream, Help.ColorScheme) usage} for the specified command, or for the parent command. */
         public void run() {
@@ -15377,6 +15382,7 @@ public class CommandLine {
                         parent.isSubcommandsCaseInsensitive(), self).getValue();
                 }
                 if (subcommand != null) {
+                    exitCode = subcommand.getCommandSpec().exitCodeOnUsageHelp();
                     if (outWriter != null) {
                         subcommand.usage(outWriter, colors);
                     } else {
```

**AI verdict:** reject  
**AI note:** Plain help misses the parent code and can reuse a stale named-subcommand code. Removing IExitCodeGenerator also breaks an unrelated documentation example.

**Your verdict:** reject

**Why:** This patch has the same stale exit-code bug as patch 15 and also breaks the example for IExitCodeGenerator. I verified both on JDK 17.

The help-command change saves the exit code only when the user names a subcommand.

---

## 18. repo-ec52e70 (`4bd2093aef43be6b`)

**Commit message:** [#2355] Bugfix: The built-in `help` subcommand should return the exit code of the subcommand's `exitCodeOnUsageHelp` value for the subcommand whose help was requested

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -2014,6 +2014,10 @@ public class CommandLine {
                 }
                 t.debug("Executing helpCommand '%s'...", fullName);
                 executeUserObject(parsed, new ArrayList<Object>());
+                if (((Object) parsed.getCommand()) instanceof HelpCommand) {
+                    Integer helpExitCode = ((HelpCommand) (Object) parsed.getCommand()).exitCodeOnUsageHelp;
+                    if (helpExitCode != null) { return helpExitCode; }
+                }
                 return parsed.getCommandSpec().exitCodeOnUsageHelp();
             }
         }
@@ -15356,6 +15360,7 @@ public class CommandLine {
                 description = "The COMMAND to display the usage help message for.")
         private String commands;
 
+        private Integer exitCodeOnUsageHelp;
         private CommandLine self;
         private PrintStream out;
         private PrintStream err;
@@ -15377,6 +15382,7 @@ public class CommandLine {
                         parent.isSubcommandsCaseInsensitive(), self).getValue();
                 }
                 if (subcommand != null) {
+                    exitCodeOnUsageHelp = subcommand.getCommandSpec().exitCodeOnUsageHelp();
                     if (outWriter != null) {
                         subcommand.usage(outWriter, colors);
                     } else {
```

**AI verdict:** reject  
**AI note:** The exit code is only written for named help. The no-argument path can return the help command's code or a stale subcommand code instead of the parent's.

**Your verdict:** reject

**Why:** This one is functionally identical to patch 15. It stores the exit code when displaying a named child’s help, then reads that field after every help invocation.

---

## 19. repo-ec52e70 (`ddbc1eaafc1384ac`)

**Commit message:** [#2355] Bugfix: The built-in `help` subcommand should return the exit code of the subcommand's `exitCodeOnUsageHelp` value for the subcommand whose help was requested

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -2014,6 +2014,10 @@ public class CommandLine {
                 }
                 t.debug("Executing helpCommand '%s'...", fullName);
                 executeUserObject(parsed, new ArrayList<Object>());
+                if (((Object) parsed.getCommand()) instanceof HelpCommand) {
+                    Integer helpCommandExitCode = ((HelpCommand) (Object) parsed.getCommand()).exitCode;
+                    if (helpCommandExitCode != null) { return helpCommandExitCode; }
+                }
                 return parsed.getCommandSpec().exitCodeOnUsageHelp();
             }
         }
@@ -15363,6 +15367,7 @@ public class CommandLine {
         private PrintWriter errWriter;
         private Help.Ansi ansi; // for backwards compatibility with pre-4.0
         private Help.ColorScheme colorScheme;
+        private Integer exitCode; // exitCodeOnUsageHelp of the command whose help was displayed
 
         /** Invokes {@link #usage(PrintStream, Help.ColorScheme) usage} for the specified command, or for the parent command. */
         public void run() {
@@ -15377,6 +15382,7 @@ public class CommandLine {
                         parent.isSubcommandsCaseInsensitive(), self).getValue();
                 }
                 if (subcommand != null) {
+                    exitCode = subcommand.getCommandSpec().exitCodeOnUsageHelp();
                     if (outWriter != null) {
                         subcommand.usage(outWriter, colors);
                     } else {
@@ -15386,6 +15392,7 @@ public class CommandLine {
                     throw new ParameterException(parent, "Unknown subcommand '" + commands + "'.", null, commands);
                 }
             } else {
+                exitCode = parent.getCommandSpec().exitCodeOnUsageHelp();
                 if (outWriter != null) {
                     parent.usage(outWriter, colors);
                 } else {
```

**AI verdict:** edit  
**AI note:** Both display paths choose the right code. Return it per invocation through the execution result to avoid stale state on early return and the repeated Object casts.

**Your verdict:** edit

**Why:** Why I’d request an edit. Standalone help has no parent, so run() returns early, before either assignment. The dispatcher then reads 17 left over from the previous invocation. The fresh-instance result confirms that the earlier call changes what standalone help returns.

I’d keep the parent and child code selection and ask the author to return that value from the current invocation, with an explicit 0 for the parentless path. That’s a localized correction to an otherwise working fix.

---

## 20. repo-5c77128 (`857f34e31d0f2ce6`)

**Commit message:** Fix #2407 when @ArgGroup is reused

```diff
diff --git a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
--- a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
+++ b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
@@ -522,7 +522,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(element, this);
             if (declaredType != null) {
-                context.argGroupElementsByType.put(declaredType, builder);
+                context.addArgGroupByType(declaredType, builder);
                 processEnclosedElements(context, roundEnv, declaredType.asElement().getEnclosedElements());
             }
         }
@@ -638,7 +638,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
                 DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(variable, this);
                 if (declaredType != null) {
-                    context.argGroupElementsByType.put(declaredType, builder);
+                    context.addArgGroupByType(declaredType, builder);
                 }
 
             } else if (!isMixin) { // params without any annotation are also positional
@@ -859,7 +859,16 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
         Map<Element, OptionSpec.Builder> options = new LinkedHashMap<Element, OptionSpec.Builder>();
         Map<Element, PositionalParamSpec.Builder> parameters = new LinkedHashMap<Element, PositionalParamSpec.Builder>();
         Map<Element, ArgGroupSpec.Builder> argGroupElementsByVar = new LinkedHashMap<Element, ArgGroupSpec.Builder>();
-        Map<DeclaredType, ArgGroupSpec.Builder> argGroupElementsByType = new LinkedHashMap<DeclaredType, ArgGroupSpec.Builder>();
+        Map<DeclaredType, List<ArgGroupSpec.Builder>> argGroupElementsByType = new LinkedHashMap<DeclaredType, List<ArgGroupSpec.Builder>>();
+
+        void addArgGroupByType(DeclaredType type, ArgGroupSpec.Builder builder) {
+            List<ArgGroupSpec.Builder> list = argGroupElementsByType.get(type);
+            if (list == null) {
+                list = new ArrayList<ArgGroupSpec.Builder>();
+                argGroupElementsByType.put(type, list);
+            }
+            list.add(builder);
+        }
         Map<CommandSpec, Set<MixinInfo>> mixinInfoMap = new IdentityHashMap<CommandSpec, Set<MixinInfo>>();
         Map<Element, IAnnotatedElement> parentCommandElements = new LinkedHashMap<Element, IAnnotatedElement>();
         Map<Element, IAnnotatedElement> specElements = new LinkedHashMap<Element, IAnnotatedElement>();
@@ -882,10 +891,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             for (Map.Entry<Element, OptionSpec.Builder> option : options.entrySet()) {
                 TypeMirror typeMirror = option.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building OptionSpec for " + option + " in arg group " + group);
-                    group.addArg(option.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building OptionSpec for " + option + " in arg group " + group);
+                        group.addArg(option.getValue().build());
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(option.getKey(), commands);
                     logger.fine("Building OptionSpec for " + option + " in spec " + commandSpec);
@@ -894,10 +905,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
             }
             for (Map.Entry<Element, PositionalParamSpec.Builder> parameter : parameters.entrySet()) {
                 TypeMirror typeMirror = parameter.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
-                    group.addArg(parameter.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
+                        group.addArg(parameter.getValue().build());
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(parameter.getKey(), commands);
                     logger.fine("Building PositionalParamSpec for " + parameter);
@@ -979,7 +992,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
             // populate the associated builder with @Options and @Parameters
             // (but no sub-groups yet)
             Map<Element, TypeElement> argGroupElementsToType = new LinkedHashMap<Element, TypeElement>();
-            Map<TypeElement, TypeElement> groupTypeToParentGroupType = new LinkedHashMap<TypeElement, TypeElement>();
+            Map<Element, TypeElement> groupTypeToParentGroupType = new LinkedHashMap<Element, TypeElement>();
             Map<TypeElement, ArgGroupSpec.Builder> argGroupsByType = new LinkedHashMap<TypeElement, ArgGroupSpec.Builder>();
             for (Map.Entry<Element, ArgGroupSpec.Builder> entry : argGroupElementsByVar.entrySet()) {
                 Element argGroupElement = entry.getKey(); // field, method or parameter
@@ -1014,24 +1027,23 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
                 Element enclosingElement = argGroupElement.getEnclosingElement();
                 if (enclosingElement.getKind() == ElementKind.CLASS || enclosingElement.getKind() == ElementKind.INTERFACE) {
                     TypeElement enclosingType = (TypeElement) typeUtils.asElement(enclosingElement.asType());
-                    groupTypeToParentGroupType.put(typeElement, enclosingType);
+                    groupTypeToParentGroupType.put(argGroupElement, enclosingType);
                 }
             }
 
             Element[] lookup = new Element[argGroupElementsByVar.size()];
             Graph graph = new Graph(argGroupElementsByVar.size());
             int i = 0;
-            Map<TypeElement, Integer> typeToIndex = new LinkedHashMap<TypeElement, Integer>();
-            for (Map.Entry<Element, ArgGroupSpec.Builder> entry : argGroupElementsByVar.entrySet()) {
-                Element argGroupElement = entry.getKey(); // field, method or parameter
-                lookup[i] = argGroupElement;
-                typeToIndex.put(argGroupElementsToType.get(argGroupElement), i++);
+            for (Element argGroupElement : argGroupElementsByVar.keySet()) {
+                lookup[i++] = argGroupElement;
             }
-            for (Map.Entry<TypeElement, Integer> entry : typeToIndex.entrySet()) {
-                TypeElement type = entry.getKey();
-                Integer parentIndex = typeToIndex.get(groupTypeToParentGroupType.get(type));
-                if (parentIndex != null) {
-                    graph.addEdge(typeToIndex.get(type), parentIndex);
+            for (int child = 0; child < lookup.length; child++) {
+                TypeElement parentType = groupTypeToParentGroupType.get(lookup[child]);
+                if (parentType == null) { continue; }
+                for (int parent = 0; parent < lookup.length; parent++) {
+                    if (argGroupElementsToType.get(lookup[parent]) == parentType) {
+                        graph.addEdge(child, parent);
+                    }
                 }
             }
             Stack<Integer> sortedGroups = graph.topologicalSort();
```

**AI verdict:** edit  
**AI note:** Per-occurrence dependency edges are plausible for nested reuse. Add a nested repeated-parent fixture and compare compiler elements by equals rather than relying on identity in the new graph traversal.

**Your verdict:** edit

**Why:** The regression fixture reuses UsernameAndPassword in two commands. That group contains --user and --pwd, with no nested @ArgGroup. It verifies the original reuse fix, but never exercises the new child-to-parent match. I’d approve the focused builder fix on its own. If the graph change stays, I’d ask for the equals() edit and a fixture where two commands reuse an outer group containing an inner group, with an assertion that both commands receive the inner option.

---

## 21. repo-ead2f42 (`e55469be972cd445`)

**Commit message:** [#1575] Bugfix: Synopsis should not cluster boolean options if posixClusteredShortOptionsAllowed=false

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -15494,7 +15494,7 @@ public class CommandLine {
                 Collections.sort(options, optionSort);// iterate in specified sort order
             }
             options.removeAll(done);
-            if (clusterBooleanOptions) { // cluster all short boolean options into a single string
+            if (clusterBooleanOptions && commandSpec.parser().posixClusteredShortOptionsAllowed()) { // cluster all short boolean options into a single string
                 List<OptionSpec> booleanOptions = new ArrayList<OptionSpec>();
                 StringBuilder clusteredRequired = new StringBuilder("-");
                 StringBuilder clusteredOptional = new StringBuilder("-");
```

**AI verdict:** edit  
**AI note:** Apply the parser flag at the default synopsis entry point. The shared renderer also serves callers that explicitly request clustering.

**Your verdict:** edit 

**Why:** I’d ask the author to move the parser-setting lookup to synopsis(), where picocli chooses the default.

---

## 22. repo-ec52e70 (`b9a99101ec474285`)

**Commit message:** [#2355] Bugfix: The built-in `help` subcommand should return the exit code of the subcommand's `exitCodeOnUsageHelp` value for the subcommand whose help was requested

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -2014,6 +2014,10 @@ public class CommandLine {
                 }
                 t.debug("Executing helpCommand '%s'...", fullName);
                 executeUserObject(parsed, new ArrayList<Object>());
+                if (((Object) parsed.getCommand()) instanceof HelpCommand) {
+                    Integer exitCode = ((HelpCommand) (Object) parsed.getCommand()).exitCodeOnUsageHelp;
+                    if (exitCode != null) { return exitCode; }
+                }
                 return parsed.getCommandSpec().exitCodeOnUsageHelp();
             }
         }
@@ -15363,6 +15367,7 @@ public class CommandLine {
         private PrintWriter errWriter;
         private Help.Ansi ansi; // for backwards compatibility with pre-4.0
         private Help.ColorScheme colorScheme;
+        private Integer exitCodeOnUsageHelp; // exit code of the subcommand whose help was requested
 
         /** Invokes {@link #usage(PrintStream, Help.ColorScheme) usage} for the specified command, or for the parent command. */
         public void run() {
@@ -15377,6 +15382,7 @@ public class CommandLine {
                         parent.isSubcommandsCaseInsensitive(), self).getValue();
                 }
                 if (subcommand != null) {
+                    exitCodeOnUsageHelp = subcommand.getCommandSpec().exitCodeOnUsageHelp();
                     if (outWriter != null) {
                         subcommand.usage(outWriter, colors);
                     } else {
```

**AI verdict:** reject  
**AI note:** Help without a command never sets the result from the parent. A previous help invocation can leak its exit code into the next one.

**Your verdict:** reject

**Why:** Same as AI note

---

## 23. repo-fa33be1 (`bb9732b42704b62e`)

**Commit message:** [#2149] bugfix: ArgSpecs are not equal if their enclosing command is different

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -9383,7 +9383,8 @@ public class CommandLine {
             }
 
             protected boolean equalsImpl(ArgSpec other) {
-                return Assert.equals(this.defaultValue, other.defaultValue)
+                return this.commandSpec == other.commandSpec
+                        && Assert.equals(this.defaultValue, other.defaultValue)
                         && Assert.equals(this.mapFallbackValue, other.mapFallbackValue)
                         && Assert.equals(this.arity, other.arity)
                         && Assert.equals(this.hidden, other.hidden)
```

**AI verdict:** edit  
**AI note:** Correct owner identity check. Cover repeat registration of an equal option and adjust the duplicate-option caller if required, as in the repository fix.

**Your verdict:** accept

**Why:** The patch fixes the reported equality bug.

---

## 24. repo-a814782 (`a2232c017bb39ef2`)

**Commit message:** [#2413] Bugfix: Nested ArgGroup options should not be printed in the Outer ArgGroup when Nested is ordered after Outer.

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -16157,11 +16157,15 @@ public class CommandLine {
             StringBuilder sb = new StringBuilder();
             for (ArgGroupSpec group : groups) {
                 List<OptionSpec> groupOptions = new ArrayList<OptionSpec>(group.allOptionsNested());
+                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>(group.allPositionalParametersNested());
+                // options and positionals of nested groups with their own heading are shown in the section of that nested group
+                for (ArgGroupSpec sub : group.subgroups()) {
+                    removeHeadedGroupArgs(sub, groupList, groupOptions, groupPositionals);
+                }
                 if (optionSort != null) { Collections.sort(groupOptions, optionSort); }
                 groupOptions.removeAll(done);
                 done.addAll(groupOptions);
 
-                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>(group.allPositionalParametersNested());
                 groupPositionals.removeAll(done);
                 done.addAll(groupPositionals);
 
@@ -16175,6 +16179,15 @@ public class CommandLine {
             return sb.toString();
         }
 
+        private static void removeHeadedGroupArgs(ArgGroupSpec sub, List<ArgGroupSpec> sectionGroups, List<OptionSpec> options, List<PositionalParamSpec> positionals) {
+            if (sectionGroups.contains(sub)) {
+                options.removeAll(sub.allOptionsNested());
+                positionals.removeAll(sub.allPositionalParametersNested());
+            } else {
+                for (ArgGroupSpec subsub : sub.subgroups()) { removeHeadedGroupArgs(subsub, sectionGroups, options, positionals); }
+            }
+        }
+
         /** Returns the list of {@code ArgGroupSpec} instances in this command that have a non-{@code null} heading, most deeply nested argument groups first.
          * @see #optionListGroupSections()
          * @since 4.4 */
```

**AI verdict:** edit  
**AI note:** Section membership is correct. Skip excluded subtrees while collecting options and keep the positional rendering change out of scope unless covered by a dedicated case.

**Your verdict:** accept

**Why:** I would still add a comment - “Could you add FILE to the regression test so it documents the positional behavior too?”

---

## 25. repo-6ecd111 (`1220269d8feee967`)

**Commit message:** [#1537] AbbreviationMatcher now treats aliases of the same object as one match

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -6478,7 +6478,7 @@ public class CommandLine {
             public CommandLine removeSubcommand(String name) {
                 String actualName = name;
                 if (parser().abbreviatedSubcommandsAllowed()) {
-                    actualName = AbbreviationMatcher.match(commands.keySet(), name, subcommandsCaseInsensitive(), commandLine);
+                    actualName = AbbreviationMatcher.match(commands, name, subcommandsCaseInsensitive(), commandLine).getFullName();
                 }
 
                 Set<String> removedNames = new TreeSet<String>();
@@ -13319,7 +13319,7 @@ public class CommandLine {
 
                 // if we find another command, we are done with the current command
                 if (commandSpec.parser().abbreviatedSubcommandsAllowed()) {
-                    arg = AbbreviationMatcher.match(commandSpec.subcommands().keySet(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this);
+                    arg = AbbreviationMatcher.match(commandSpec.subcommands(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 if (commandSpec.subcommands().containsKey(arg)) {
                     CommandLine subcommand = commandSpec.subcommands().get(arg);
@@ -13344,17 +13344,19 @@ public class CommandLine {
                 // A single option may be without option parameters, like "-v" or "--verbose" (a boolean value),
                 // or an option may have one or more option parameters.
                 // A parameter may be attached to the option.
-                Set<String> aggregatedOptionNames = new LinkedHashSet<String>();
+                Map<String, Object> aggregatedOptionNames = new LinkedHashMap<String, Object>();
                 if (commandSpec.parser().abbreviatedOptionsAllowed()) {
-                    aggregatedOptionNames.addAll(commandSpec.optionsMap().keySet());
-                    aggregatedOptionNames.addAll(commandSpec.negatedOptionsMap().keySet());
-                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this);
+                    aggregatedOptionNames.putAll(commandSpec.optionsMap());
+                    for (String negated : commandSpec.negatedOptionsMap().keySet()) {
+                        aggregatedOptionNames.put(negated, negated); // distinct value: a negated name is not an alias of the option
+                    }
+                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 LookBehind lookBehind = LookBehind.SEPARATE;
                 int separatorIndex = arg.indexOf(separator);
                 if (separatorIndex > 0) {
                     String key = arg.substring(0, separatorIndex);
-                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this); //#1159, #1162
+                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName(); //#1159, #1162
                     // be greedy. Consume the whole arg as an option if possible.
                     if (isStandaloneOption(key) && isStandaloneOption(arg)) {
                         tracer.warn("Both '%s' and '%s' are valid option names in %s. Using '%s'...%n", arg, key, getCommandName(), arg);
@@ -14823,8 +14825,8 @@ public class CommandLine {
                 Map<String, CommandLine> parentSubcommands = parent.getCommandSpec().subcommands();
                 String fullName = commands;
                 if (parent.isAbbreviatedSubcommandsAllowed()) {
-                    fullName = AbbreviationMatcher.match(parentSubcommands.keySet(), fullName,
-                            parent.isSubcommandsCaseInsensitive(), self);
+                    fullName = AbbreviationMatcher.match(parentSubcommands, fullName,
+                            parent.isSubcommandsCaseInsensitive(), self).getFullName();
                 }
                 CommandLine subcommand = parentSubcommands.get(fullName);
                 if (subcommand != null) {
@@ -18428,17 +18430,35 @@ public class CommandLine {
             return str;
         }
 
-        /** Returns the non-abbreviated name if found, otherwise returns the specified original abbreviation value. */
-        public static String match(Set<String> set, String abbreviation, boolean caseInsensitive, CommandLine source) {
-            if (set.contains(abbreviation) || set.isEmpty()) { // return exact match
-                return abbreviation;
+        /** The result of matching an abbreviation: the full (non-abbreviated) name and the value associated with it. */
+        static class MatchResult<T> {
+            private final String fullName;
+            private final T value;
+            MatchResult(String fullName, T value) { this.fullName = fullName; this.value = value; }
+            public String getFullName() { return fullName; }
+            public T getValue() { return value; }
+        }
+
+        /** Returns the non-abbreviated name if found, otherwise returns the specified original abbreviation value.
+         * Names that map to the same value (aliases of the same object) count as a single match. */
+        public static <T> MatchResult<T> match(Map<String, T> map, String abbreviation, boolean caseInsensitive, CommandLine source) {
+            if (map.containsKey(abbreviation) || map.isEmpty()) { // return exact match
+                return new MatchResult<T>(abbreviation, map.get(abbreviation));
             }
             List<String> abbreviatedKeyChunks = splitIntoChunks(abbreviation, caseInsensitive);
             List<String> candidates = new ArrayList<String>();
-            for (String key : set) {
-                List<String> keyChunks = splitIntoChunks(key, caseInsensitive);
+            List<T> candidateValues = new ArrayList<T>();
+            for (Map.Entry<String, T> entry : map.entrySet()) {
+                List<String> keyChunks = splitIntoChunks(entry.getKey(), caseInsensitive);
                 if (matchKeyChunks(abbreviatedKeyChunks, keyChunks, caseInsensitive)) {
-                    candidates.add(key);
+                    boolean duplicate = false; // aliases of the same object are one match
+                    for (T existing : candidateValues) {
+                        if (existing == entry.getValue()) { duplicate = true; break; }
+                    }
+                    if (!duplicate) {
+                        candidates.add(entry.getKey());
+                        candidateValues.add(entry.getValue());
+                    }
                 }
             }
             if (candidates.size() > 1) {
@@ -18446,7 +18466,10 @@ public class CommandLine {
                 throw new ParameterException(source, "Error: '" + abbreviation + "' is not unique: it matches '" +
                         str.substring(1, str.length() - 1).replace(", ", "', '") + "'");
             }
-            return candidates.isEmpty() ? abbreviation : candidates.get(0); // return the original if no match found
+            if (candidates.isEmpty()) { // return the original if no match found
+                return new MatchResult<T>(abbreviation, null);
+            }
+            return new MatchResult<T>(candidates.get(0), candidateValues.get(0));
         }
 
         private static boolean matchKeyChunks(List<String> abbreviatedKeyChunks, List<String> keyChunks, boolean caseInsensitive) {
```

**AI verdict:** reject  
**AI note:** Assigning each negated spelling its own String identity makes two negative aliases for the same option spuriously ambiguous. Preserve the target identity and cover repeatable subcommand resolution.

**Your verdict:** reject

**Why:** The matcher checks existing == entry.getValue() to decide whether two names are aliases. That works for the positive names because both map to the same OptionSpec. For the negative names, the loop replaces that shared target with the spelling itself. The matcher therefore sees "--no-color" and "--no-colour" as two distinct targets.

---

## 26. repo-6ecd111 (`85632a1910930a0c`)

**Commit message:** [#1537] AbbreviationMatcher now treats aliases of the same object as one match

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -6478,7 +6478,7 @@ public class CommandLine {
             public CommandLine removeSubcommand(String name) {
                 String actualName = name;
                 if (parser().abbreviatedSubcommandsAllowed()) {
-                    actualName = AbbreviationMatcher.match(commands.keySet(), name, subcommandsCaseInsensitive(), commandLine);
+                    actualName = AbbreviationMatcher.match(commands, name, subcommandsCaseInsensitive(), commandLine).getFullName();
                 }
 
                 Set<String> removedNames = new TreeSet<String>();
@@ -13319,7 +13319,7 @@ public class CommandLine {
 
                 // if we find another command, we are done with the current command
                 if (commandSpec.parser().abbreviatedSubcommandsAllowed()) {
-                    arg = AbbreviationMatcher.match(commandSpec.subcommands().keySet(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this);
+                    arg = AbbreviationMatcher.match(commandSpec.subcommands(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 if (commandSpec.subcommands().containsKey(arg)) {
                     CommandLine subcommand = commandSpec.subcommands().get(arg);
@@ -13344,17 +13344,17 @@ public class CommandLine {
                 // A single option may be without option parameters, like "-v" or "--verbose" (a boolean value),
                 // or an option may have one or more option parameters.
                 // A parameter may be attached to the option.
-                Set<String> aggregatedOptionNames = new LinkedHashSet<String>();
+                Map<String, OptionSpec> aggregatedOptionNames = new LinkedHashMap<String, OptionSpec>();
                 if (commandSpec.parser().abbreviatedOptionsAllowed()) {
-                    aggregatedOptionNames.addAll(commandSpec.optionsMap().keySet());
-                    aggregatedOptionNames.addAll(commandSpec.negatedOptionsMap().keySet());
-                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this);
+                    aggregatedOptionNames.putAll(commandSpec.optionsMap());
+                    aggregatedOptionNames.putAll(commandSpec.negatedOptionsMap());
+                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 LookBehind lookBehind = LookBehind.SEPARATE;
                 int separatorIndex = arg.indexOf(separator);
                 if (separatorIndex > 0) {
                     String key = arg.substring(0, separatorIndex);
-                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this); //#1159, #1162
+                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName(); //#1159, #1162
                     // be greedy. Consume the whole arg as an option if possible.
                     if (isStandaloneOption(key) && isStandaloneOption(arg)) {
                         tracer.warn("Both '%s' and '%s' are valid option names in %s. Using '%s'...%n", arg, key, getCommandName(), arg);
@@ -14823,8 +14823,8 @@ public class CommandLine {
                 Map<String, CommandLine> parentSubcommands = parent.getCommandSpec().subcommands();
                 String fullName = commands;
                 if (parent.isAbbreviatedSubcommandsAllowed()) {
-                    fullName = AbbreviationMatcher.match(parentSubcommands.keySet(), fullName,
-                            parent.isSubcommandsCaseInsensitive(), self);
+                    fullName = AbbreviationMatcher.match(parentSubcommands, fullName,
+                            parent.isSubcommandsCaseInsensitive(), self).getFullName();
                 }
                 CommandLine subcommand = parentSubcommands.get(fullName);
                 if (subcommand != null) {
@@ -18429,24 +18429,52 @@ public class CommandLine {
         }
 
         /** Returns the non-abbreviated name if found, otherwise returns the specified original abbreviation value. */
-        public static String match(Set<String> set, String abbreviation, boolean caseInsensitive, CommandLine source) {
-            if (set.contains(abbreviation) || set.isEmpty()) { // return exact match
-                return abbreviation;
+        public static <T> MatchResult<T> match(Map<String, T> map, String abbreviation, boolean caseInsensitive, CommandLine source) {
+            if (map.containsKey(abbreviation) || map.isEmpty()) { // return exact match
+                return new MatchResult<T>(abbreviation, map.get(abbreviation));
             }
             List<String> abbreviatedKeyChunks = splitIntoChunks(abbreviation, caseInsensitive);
             List<String> candidates = new ArrayList<String>();
-            for (String key : set) {
+            for (String key : map.keySet()) {
                 List<String> keyChunks = splitIntoChunks(key, caseInsensitive);
                 if (matchKeyChunks(abbreviatedKeyChunks, keyChunks, caseInsensitive)) {
                     candidates.add(key);
                 }
             }
+            // aliases of the same object count as a single match (#1537)
+            if (candidates.size() > 1) {
+                T first = map.get(candidates.get(0));
+                boolean same = true;
+                for (int i = 1; same && i < candidates.size(); i++) {
+                    T other = map.get(candidates.get(i));
+                    same = first == null ? other == null : first.equals(other);
+                }
+                if (same) {
+                    String best = candidates.get(0);
+                    if (first instanceof CommandLine) { // prefer the primary command name
+                        String name = ((CommandLine) first).getCommandName();
+                        if (candidates.contains(name)) { best = name; }
+                    }
+                    return new MatchResult<T>(best, first);
+                }
+            }
             if (candidates.size() > 1) {
                 String str = candidates.toString();
                 throw new ParameterException(source, "Error: '" + abbreviation + "' is not unique: it matches '" +
                         str.substring(1, str.length() - 1).replace(", ", "', '") + "'");
             }
-            return candidates.isEmpty() ? abbreviation : candidates.get(0); // return the original if no match found
+            // return the original if no match found
+            String result = candidates.isEmpty() ? abbreviation : candidates.get(0);
+            return new MatchResult<T>(result, map.get(result));
+        }
+
+        /** The result of matching an abbreviation: the full name and the object it maps to (or {@code null}). */
+        static class MatchResult<T> {
+            private final String fullName;
+            private final T value;
+            MatchResult(String fullName, T value) { this.fullName = fullName; this.value = value; }
+            public String getFullName() { return fullName; }
+            public T getValue() { return value; }
         }
 
         private static boolean matchKeyChunks(List<String> abbreviatedKeyChunks, List<String> keyChunks, boolean caseInsensitive) {
```

**AI verdict:** reject  
**AI note:** Using first.equals(other) treats separately allocated equal targets as aliases and suppresses a required ambiguity error. The requested rule is reference identity.

**Your verdict:** reject

**Why:** An abbreviation can match several names when they all refer to the same registered command object. The candidate uses equals() to decide that question.

---

## 27. repo-d3d82b6 (`8a6d5a4ac17962bb`)

**Commit message:** [#2058] Bugfix: superfluous defaultValue for options with IParameterConsumer

```diff
diff --git a/RELEASE-NOTES.md b/RELEASE-NOTES.md
--- a/RELEASE-NOTES.md
+++ b/RELEASE-NOTES.md
@@ -23,6 +23,7 @@ Artifacts in this release are signed by Remko Popma (6601 E5C0 8DCC BB96).
 
 ## <a name="4.7.6-fixes"></a> Fixed issues
 
+* [#2058] Bugfix: `defaultValue` should not be applied in addition to user-specified value for options with a custom `IParameterConsumer`.
 * [#2047] DEP: Bump andymckay/append-gist-action from 1fbfbbce708a39bd45846f0955ed5521f2099c6d to 6e8d64427fe47cbacf4ab6b890411f1d67c07f3e
 * [#2091] DEP: Bump actions/checkout from 3.5.2 to 3.6.0
 * [#2085] DEP: Bump github/codeql-action from 2.3.5 to 2.21.4
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -14153,6 +14153,7 @@ public class CommandLine {
 
             if (argSpec.parameterConsumer() != null) {
                 argSpec.parameterConsumer().consumeParameters(args, argSpec, commandSpec);
+                addToInitialized(argSpec, initialized); // #2058 do not apply defaultValue in addition to user-specified value
                 return args.size() - originalSize;
             }
             boolean consumeOnlyOne = commandSpec.parser().aritySatisfiedByAttachedOptionParam() && lookBehind.isAttached();
```

**AI verdict:** accept  
**AI note:** Marks the argument initialized after the consumer returns. Preserves user-managed values and documents the fix.

**Your verdict:** accept

**Why:** The bug was a missing step after the consumer finished: picocli could later append the configured default to a list that already contained the user’s value. The added line marks the argument as initialized before returning. It preserves the collection the consumer populated, and if the consumer throws, the line is never reached.

---

## 28. repo-6aa90af (`9227a29ea4d2aa56`)

**Commit message:** [#2380] Bugfix: boolean with `arity=0` and `defaultValue=false` behaved unexpectedly

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -13720,6 +13720,7 @@ public class CommandLine {
                 applyGroupDefaults(defaultValueProvider, sub, required, initialized);
             }
         }
+        private boolean applyingDefaultValue; // #2380 true while initializing a default value
         private boolean applyDefault(IDefaultValueProvider defaultValueProvider, ArgSpec arg) throws Exception {
 
             // Default value provider return value is only used if provider exists and if value
@@ -13734,7 +13735,12 @@ public class CommandLine {
                 if (tracer.isDebug()) {
                     tracer.debug("Applying defaultValue (%s)%s to %s on %s", displayDefaultVal, provider, arg, arg.scopeString());}
                 Range arity = arg.arity().min(Math.max(1, arg.arity().min));
-                applyOption(arg, false, LookBehind.SEPARATE, false, arity, stack(defaultValue), new HashSet<ArgSpec>(), arg.toString);
+                applyingDefaultValue = true;
+                try {
+                    applyOption(arg, false, LookBehind.SEPARATE, false, arity, stack(defaultValue), new HashSet<ArgSpec>(), arg.toString);
+                } finally {
+                    applyingDefaultValue = false;
+                }
                 arg.valueIsDefaultValue = true;
             } else {
                 if (arg.typeInfo().isOptional()) {
@@ -14226,7 +14232,7 @@ public class CommandLine {
             String value = noMoreValues ? null : args.pop();
             String quotedValue = value;
             if (commandSpec.parser().trimQuotes() && !alreadyUnquoted) {value = unquote(value);}
-            Range arity = argSpec.arity().isUnspecified ? derivedArity : argSpec.arity(); // #509
+            Range arity = argSpec.arity().isUnspecified || applyingDefaultValue ? derivedArity : argSpec.arity(); // #509 #2380
             if (arity.max == 0 && !arity.isUnspecified && lookBehind == LookBehind.ATTACHED_WITH_SEPARATOR) { // #509
                 throw new MaxValuesExceededException(CommandLine.this, optionDescription("", argSpec, 0) +
                         " should be specified without '" + value + "' parameter");
```

**AI verdict:** edit  
**AI note:** Narrow the fix to boolean toggling during initialization. The builder already tracks default initialization and the new flag changes arity selection for other single-value defaults.

**Your verdict:** reject

**Why:** I tested two declarations with an empty command line:
Declaration	Before patch	Patch 28	Upstream fix
Boolean --flag, arity="0", default "false"	true	false	false
String --label, arity="0..1", default "--other", fallback "fallback"; --other is also a declared option	"fallback"	MissingParameterException	"fallback"


Why I’d reject it. The second row turns the earlier concern from patches 8 and 11 into a demonstrated regression. Picocli previously recognized the option-like string and used the fallback. Patch 28 instead reports that --label is missing a parameter, although the user never supplied --label.
The fix belongs where picocli flips the boolean. Guard that operation with the existing parseResultBuilder.isInitializingDefaultValues flag, and both rows behave correctly.

---

## 29. repo-6ecd111 (`bd1ceb82eaa7ff11`)

**Commit message:** [#1537] AbbreviationMatcher now treats aliases of the same object as one match

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -6478,7 +6478,7 @@ public class CommandLine {
             public CommandLine removeSubcommand(String name) {
                 String actualName = name;
                 if (parser().abbreviatedSubcommandsAllowed()) {
-                    actualName = AbbreviationMatcher.match(commands.keySet(), name, subcommandsCaseInsensitive(), commandLine);
+                    actualName = AbbreviationMatcher.match(commands, name, subcommandsCaseInsensitive(), commandLine).getFullName();
                 }
 
                 Set<String> removedNames = new TreeSet<String>();
@@ -13319,7 +13319,7 @@ public class CommandLine {
 
                 // if we find another command, we are done with the current command
                 if (commandSpec.parser().abbreviatedSubcommandsAllowed()) {
-                    arg = AbbreviationMatcher.match(commandSpec.subcommands().keySet(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this);
+                    arg = AbbreviationMatcher.match(commandSpec.subcommands(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 if (commandSpec.subcommands().containsKey(arg)) {
                     CommandLine subcommand = commandSpec.subcommands().get(arg);
@@ -13344,17 +13344,20 @@ public class CommandLine {
                 // A single option may be without option parameters, like "-v" or "--verbose" (a boolean value),
                 // or an option may have one or more option parameters.
                 // A parameter may be attached to the option.
-                Set<String> aggregatedOptionNames = new LinkedHashSet<String>();
+                Map<String, Object> aggregatedOptionNames = new LinkedHashMap<String, Object>();
                 if (commandSpec.parser().abbreviatedOptionsAllowed()) {
-                    aggregatedOptionNames.addAll(commandSpec.optionsMap().keySet());
-                    aggregatedOptionNames.addAll(commandSpec.negatedOptionsMap().keySet());
-                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this);
+                    aggregatedOptionNames.putAll(commandSpec.optionsMap());
+                    for (Map.Entry<String, OptionSpec> entry : commandSpec.negatedOptionsMap().entrySet()) {
+                        // wrap, so that a negated name is never treated as an alias of the same option's non-negated name
+                        aggregatedOptionNames.put(entry.getKey(), Collections.singletonList(entry.getValue()));
+                    }
+                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 LookBehind lookBehind = LookBehind.SEPARATE;
                 int separatorIndex = arg.indexOf(separator);
                 if (separatorIndex > 0) {
                     String key = arg.substring(0, separatorIndex);
-                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this); //#1159, #1162
+                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName(); //#1159, #1162
                     // be greedy. Consume the whole arg as an option if possible.
                     if (isStandaloneOption(key) && isStandaloneOption(arg)) {
                         tracer.warn("Both '%s' and '%s' are valid option names in %s. Using '%s'...%n", arg, key, getCommandName(), arg);
@@ -14823,8 +14826,8 @@ public class CommandLine {
                 Map<String, CommandLine> parentSubcommands = parent.getCommandSpec().subcommands();
                 String fullName = commands;
                 if (parent.isAbbreviatedSubcommandsAllowed()) {
-                    fullName = AbbreviationMatcher.match(parentSubcommands.keySet(), fullName,
-                            parent.isSubcommandsCaseInsensitive(), self);
+                    fullName = AbbreviationMatcher.match(parentSubcommands, fullName,
+                            parent.isSubcommandsCaseInsensitive(), self).getFullName();
                 }
                 CommandLine subcommand = parentSubcommands.get(fullName);
                 if (subcommand != null) {
@@ -18428,25 +18431,47 @@ public class CommandLine {
             return str;
         }
 
-        /** Returns the non-abbreviated name if found, otherwise returns the specified original abbreviation value. */
-        public static String match(Set<String> set, String abbreviation, boolean caseInsensitive, CommandLine source) {
-            if (set.contains(abbreviation) || set.isEmpty()) { // return exact match
-                return abbreviation;
+        /** The result of a match: the non-abbreviated name and its value in the map. */
+        static class MatchResult<T> {
+            private final String fullName;
+            private final T value;
+            MatchResult(String fullName, T value) { this.fullName = fullName; this.value = value; }
+            /** Returns the non-abbreviated name, or the original abbreviation if there was no match. */
+            public String getFullName() { return fullName; }
+            /** Returns the value associated with the full name, or {@code null} if there was no match. */
+            public T getValue() { return value; }
+        }
+
+        /** Returns the non-abbreviated name if found, otherwise returns the specified original abbreviation value.
+         * Candidates that map to the same value object (aliases) are treated as a single match. */
+        public static <T> MatchResult<T> match(Map<String, T> map, String abbreviation, boolean caseInsensitive, CommandLine source) {
+            if (map.containsKey(abbreviation) || map.isEmpty()) { // return exact match
+                return new MatchResult<T>(abbreviation, map.get(abbreviation));
             }
             List<String> abbreviatedKeyChunks = splitIntoChunks(abbreviation, caseInsensitive);
             List<String> candidates = new ArrayList<String>();
-            for (String key : set) {
+            for (String key : map.keySet()) {
                 List<String> keyChunks = splitIntoChunks(key, caseInsensitive);
                 if (matchKeyChunks(abbreviatedKeyChunks, keyChunks, caseInsensitive)) {
                     candidates.add(key);
                 }
             }
-            if (candidates.size() > 1) {
+            boolean ambiguous = false;
+            for (int i = 1; i < candidates.size(); i++) { // #1537 aliases of the same object are not ambiguous
+                if (map.get(candidates.get(i)) != map.get(candidates.get(0))) {
+                    ambiguous = true;
+                    break;
+                }
+            }
+            if (ambiguous) {
                 String str = candidates.toString();
                 throw new ParameterException(source, "Error: '" + abbreviation + "' is not unique: it matches '" +
                         str.substring(1, str.length() - 1).replace(", ", "', '") + "'");
             }
-            return candidates.isEmpty() ? abbreviation : candidates.get(0); // return the original if no match found
+            if (candidates.isEmpty()) { // return the original if no match found
+                return new MatchResult<T>(abbreviation, map.get(abbreviation));
+            }
+            return new MatchResult<T>(candidates.get(0), map.get(candidates.get(0)));
         }
 
         private static boolean matchKeyChunks(List<String> abbreviatedKeyChunks, List<String> keyChunks, boolean caseInsensitive) {
```

**AI verdict:** reject  
**AI note:** Each negative alias gets a freshly allocated singletonList. The identity-based matcher sees different wrappers even when both spellings negate the exact same option.

**Your verdict:** reject

**Why:** I reproduced the failure on JDK 17. With --color and --colour declared as names for one negatable boolean, the candidate accepts both --no-color and --no-colour, yet rejects their shared abbreviation --no-col.

---

## 30. repo-fa33be1 (`77b614591b4690d3`)

**Commit message:** [#2149] bugfix: ArgSpecs are not equal if their enclosing command is different

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -9398,7 +9398,8 @@ public class CommandLine {
                         && Assert.equals(this.parameterConsumer, other.parameterConsumer)
                         && Assert.equals(this.preprocessor, other.preprocessor)
                         && this.typeInfo.equals(other.typeInfo)
-                        && this.scopeType.equals(other.scopeType);
+                        && this.scopeType.equals(other.scopeType)
+                        && this.commandSpec == other.commandSpec; // #2149 identity: avoids recursion into CommandSpec
             }
             protected int hashCodeImpl() {
                 return 17
```

**AI verdict:** edit  
**AI note:** Owner identity distinguishes the specs. Verify same-owner duplicate registration and preserve the equal-option registration behavior covered by picocli's companion change.

**Your verdict:** accept

**Why:** This patch adds the owning command to ArgSpec equality. It places the identity check at the end of the comparison.

---

## 31. repo-5c77128 (`37c0abbdf853eda2`)

**Commit message:** Fix #2407 when @ArgGroup is reused

```diff
diff --git a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
--- a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
+++ b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
@@ -522,7 +522,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(element, this);
             if (declaredType != null) {
-                context.argGroupElementsByType.put(declaredType, builder);
+                context.addArgGroupForType(declaredType, builder);
                 processEnclosedElements(context, roundEnv, declaredType.asElement().getEnclosedElements());
             }
         }
@@ -638,7 +638,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
                 DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(variable, this);
                 if (declaredType != null) {
-                    context.argGroupElementsByType.put(declaredType, builder);
+                    context.addArgGroupForType(declaredType, builder);
                 }
 
             } else if (!isMixin) { // params without any annotation are also positional
@@ -859,13 +859,24 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
         Map<Element, OptionSpec.Builder> options = new LinkedHashMap<Element, OptionSpec.Builder>();
         Map<Element, PositionalParamSpec.Builder> parameters = new LinkedHashMap<Element, PositionalParamSpec.Builder>();
         Map<Element, ArgGroupSpec.Builder> argGroupElementsByVar = new LinkedHashMap<Element, ArgGroupSpec.Builder>();
-        Map<DeclaredType, ArgGroupSpec.Builder> argGroupElementsByType = new LinkedHashMap<DeclaredType, ArgGroupSpec.Builder>();
+        Map<DeclaredType, List<ArgGroupSpec.Builder>> argGroupElementsByType = new LinkedHashMap<DeclaredType, List<ArgGroupSpec.Builder>>();
         Map<CommandSpec, Set<MixinInfo>> mixinInfoMap = new IdentityHashMap<CommandSpec, Set<MixinInfo>>();
         Map<Element, IAnnotatedElement> parentCommandElements = new LinkedHashMap<Element, IAnnotatedElement>();
         Map<Element, IAnnotatedElement> specElements = new LinkedHashMap<Element, IAnnotatedElement>();
         Map<Element, IAnnotatedElement> unmatchedElements = new LinkedHashMap<Element, IAnnotatedElement>();
         Set<CommandSpec> commandsRequestingStandardHelpOptions = new LinkedHashSet<CommandSpec>();
 
+        void addArgGroupForType(DeclaredType type, ArgGroupSpec.Builder builder) {
+            List<ArgGroupSpec.Builder> list = argGroupElementsByType.get(type);
+            if (list == null) {
+                list = new ArrayList<ArgGroupSpec.Builder>();
+                argGroupElementsByType.put(type, list);
+            }
+            if (!list.contains(builder)) {
+                list.add(builder);
+            }
+        }
+
         private void connectModel(AbstractCommandSpecProcessor proc) {
             logger.fine("---------------------------");
             logger.fine("Known commands...");
@@ -882,10 +893,13 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             for (Map.Entry<Element, OptionSpec.Builder> option : options.entrySet()) {
                 TypeMirror typeMirror = option.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building OptionSpec for " + option + " in arg group " + group);
-                    group.addArg(option.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    OptionSpec optionSpec = option.getValue().build();
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building OptionSpec for " + option + " in arg group " + group);
+                        group.addArg(optionSpec);
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(option.getKey(), commands);
                     logger.fine("Building OptionSpec for " + option + " in spec " + commandSpec);
@@ -894,10 +908,13 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
             }
             for (Map.Entry<Element, PositionalParamSpec.Builder> parameter : parameters.entrySet()) {
                 TypeMirror typeMirror = parameter.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
-                    group.addArg(parameter.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    PositionalParamSpec positionalSpec = parameter.getValue().build();
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
+                        group.addArg(positionalSpec);
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(parameter.getKey(), commands);
                     logger.fine("Building PositionalParamSpec for " + parameter);
@@ -979,8 +996,8 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
             // populate the associated builder with @Options and @Parameters
             // (but no sub-groups yet)
             Map<Element, TypeElement> argGroupElementsToType = new LinkedHashMap<Element, TypeElement>();
-            Map<TypeElement, TypeElement> groupTypeToParentGroupType = new LinkedHashMap<TypeElement, TypeElement>();
-            Map<TypeElement, ArgGroupSpec.Builder> argGroupsByType = new LinkedHashMap<TypeElement, ArgGroupSpec.Builder>();
+            Map<Element, TypeElement> groupElementToEnclosingType = new LinkedHashMap<Element, TypeElement>();
+            Set<TypeElement> argGroupTypes = new LinkedHashSet<TypeElement>();
             for (Map.Entry<Element, ArgGroupSpec.Builder> entry : argGroupElementsByVar.entrySet()) {
                 Element argGroupElement = entry.getKey(); // field, method or parameter
                 ArgGroupSpec.Builder builder = entry.getValue();
@@ -1009,29 +1026,40 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
                         builder.addArg(positional);
                     }
                 }
-                argGroupsByType.put(typeElement, builder);
+                argGroupTypes.add(typeElement);
                 argGroupElementsToType.put(argGroupElement, typeElement);
                 Element enclosingElement = argGroupElement.getEnclosingElement();
                 if (enclosingElement.getKind() == ElementKind.CLASS || enclosingElement.getKind() == ElementKind.INTERFACE) {
                     TypeElement enclosingType = (TypeElement) typeUtils.asElement(enclosingElement.asType());
-                    groupTypeToParentGroupType.put(typeElement, enclosingType);
+                    groupElementToEnclosingType.put(argGroupElement, enclosingType);
                 }
             }
 
             Element[] lookup = new Element[argGroupElementsByVar.size()];
             Graph graph = new Graph(argGroupElementsByVar.size());
             int i = 0;
-            Map<TypeElement, Integer> typeToIndex = new LinkedHashMap<TypeElement, Integer>();
+            // the same group type may be used by multiple elements (reused @ArgGroup): keep all of them
+            Map<TypeElement, List<Integer>> typeToIndexes = new LinkedHashMap<TypeElement, List<Integer>>();
+            Map<Element, Integer> elementToIndex = new LinkedHashMap<Element, Integer>();
             for (Map.Entry<Element, ArgGroupSpec.Builder> entry : argGroupElementsByVar.entrySet()) {
                 Element argGroupElement = entry.getKey(); // field, method or parameter
                 lookup[i] = argGroupElement;
-                typeToIndex.put(argGroupElementsToType.get(argGroupElement), i++);
+                elementToIndex.put(argGroupElement, i);
+                TypeElement groupType = argGroupElementsToType.get(argGroupElement);
+                List<Integer> indexes = typeToIndexes.get(groupType);
+                if (indexes == null) {
+                    indexes = new ArrayList<Integer>();
+                    typeToIndexes.put(groupType, indexes);
+                }
+                indexes.add(i++);
             }
-            for (Map.Entry<TypeElement, Integer> entry : typeToIndex.entrySet()) {
-                TypeElement type = entry.getKey();
-                Integer parentIndex = typeToIndex.get(groupTypeToParentGroupType.get(type));
-                if (parentIndex != null) {
-                    graph.addEdge(typeToIndex.get(type), parentIndex);
+            for (Map.Entry<Element, Integer> entry : elementToIndex.entrySet()) {
+                TypeElement enclosingType = groupElementToEnclosingType.get(entry.getKey());
+                List<Integer> parentIndexes = typeToIndexes.get(enclosingType);
+                if (parentIndexes != null) {
+                    for (Integer parentIndex : parentIndexes) {
+                        graph.addEdge(entry.getValue(), parentIndex);
+                    }
                 }
             }
             Stack<Integer> sortedGroups = graph.topologicalSort();
@@ -1048,8 +1076,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
                 Types typeUtils = proc.processingEnv.getTypeUtils();
                 TypeElement parentGroupElement = (TypeElement) typeUtils.asElement(argGroupElement.getEnclosingElement().asType());
-                ArgGroupSpec.Builder parentGroup = argGroupsByType.get(parentGroupElement);
-                if (parentGroup != null) {
+                if (argGroupTypes.contains(parentGroupElement)) {
                     // there may be multiple commands/subcommands with this parent arg group
                     for (Map.Entry<Element, ArgGroupSpec.Builder> entry : argGroupElementsByVar.entrySet()) {
                         TypeMirror entryTypeMirror = entry.getKey().asType();
```

**AI verdict:** reject  
**AI note:** Builds one mutable OptionSpec or PositionalParamSpec outside the loop and attaches it to multiple groups. Group ownership can be overwritten; build an independent spec for every owner.

**Your verdict:** reject

**Why:** The patch makes picocli’s regression fixture compile, but the resulting command model is wrong. On JDK 17, both --user and --pwd in the edit command pointed back to the wrong group. The fix is small but necessary: call group.addArg(option.getValue().build()) inside the loop, and do the same for positionals. Each group can reuse the Java declaration while owning its own argument spec.

---

## 32. repo-5c77128 (`63761fc01ce3b59f`)

**Commit message:** Fix #2407 when @ArgGroup is reused

```diff
diff --git a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
--- a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
+++ b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
@@ -522,7 +522,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(element, this);
             if (declaredType != null) {
-                context.argGroupElementsByType.put(declaredType, builder);
+                context.addArgGroupByType(declaredType, builder);
                 processEnclosedElements(context, roundEnv, declaredType.asElement().getEnclosedElements());
             }
         }
@@ -638,7 +638,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
                 DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(variable, this);
                 if (declaredType != null) {
-                    context.argGroupElementsByType.put(declaredType, builder);
+                    context.addArgGroupByType(declaredType, builder);
                 }
 
             } else if (!isMixin) { // params without any annotation are also positional
@@ -859,7 +859,16 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
         Map<Element, OptionSpec.Builder> options = new LinkedHashMap<Element, OptionSpec.Builder>();
         Map<Element, PositionalParamSpec.Builder> parameters = new LinkedHashMap<Element, PositionalParamSpec.Builder>();
         Map<Element, ArgGroupSpec.Builder> argGroupElementsByVar = new LinkedHashMap<Element, ArgGroupSpec.Builder>();
-        Map<DeclaredType, ArgGroupSpec.Builder> argGroupElementsByType = new LinkedHashMap<DeclaredType, ArgGroupSpec.Builder>();
+        Map<DeclaredType, List<ArgGroupSpec.Builder>> argGroupElementsByType = new LinkedHashMap<DeclaredType, List<ArgGroupSpec.Builder>>();
+
+        void addArgGroupByType(DeclaredType type, ArgGroupSpec.Builder builder) {
+            List<ArgGroupSpec.Builder> list = argGroupElementsByType.get(type);
+            if (list == null) {
+                list = new ArrayList<ArgGroupSpec.Builder>();
+                argGroupElementsByType.put(type, list);
+            }
+            list.add(builder);
+        }
         Map<CommandSpec, Set<MixinInfo>> mixinInfoMap = new IdentityHashMap<CommandSpec, Set<MixinInfo>>();
         Map<Element, IAnnotatedElement> parentCommandElements = new LinkedHashMap<Element, IAnnotatedElement>();
         Map<Element, IAnnotatedElement> specElements = new LinkedHashMap<Element, IAnnotatedElement>();
@@ -882,10 +891,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             for (Map.Entry<Element, OptionSpec.Builder> option : options.entrySet()) {
                 TypeMirror typeMirror = option.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building OptionSpec for " + option + " in arg group " + group);
-                    group.addArg(option.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building OptionSpec for " + option + " in arg group " + group);
+                        group.addArg(option.getValue().build());
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(option.getKey(), commands);
                     logger.fine("Building OptionSpec for " + option + " in spec " + commandSpec);
@@ -894,10 +905,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
             }
             for (Map.Entry<Element, PositionalParamSpec.Builder> parameter : parameters.entrySet()) {
                 TypeMirror typeMirror = parameter.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
-                    group.addArg(parameter.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
+                        group.addArg(parameter.getValue().build());
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(parameter.getKey(), commands);
                     logger.fine("Building PositionalParamSpec for " + parameter);
```

**AI verdict:** accept  
**AI note:** Retains each usage-site builder and builds separate argument specs for each group, for both option and positional members.

**Your verdict:** accept

**Why:** Each group receives a fresh OptionSpec, so building the second group preserves the first group’s ownership. The positional-parameter loop follows the same pattern. Both registration paths use the same helper to append builders, keeping the change focused on the reuse bug.

---

## 33. repo-6ecd111 (`745e93e8fb1a7425`)

**Commit message:** [#1537] AbbreviationMatcher now treats aliases of the same object as one match

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -6478,7 +6478,7 @@ public class CommandLine {
             public CommandLine removeSubcommand(String name) {
                 String actualName = name;
                 if (parser().abbreviatedSubcommandsAllowed()) {
-                    actualName = AbbreviationMatcher.match(commands.keySet(), name, subcommandsCaseInsensitive(), commandLine);
+                    actualName = AbbreviationMatcher.match(commands, name, subcommandsCaseInsensitive(), commandLine).getFullName();
                 }
 
                 Set<String> removedNames = new TreeSet<String>();
@@ -13319,7 +13319,7 @@ public class CommandLine {
 
                 // if we find another command, we are done with the current command
                 if (commandSpec.parser().abbreviatedSubcommandsAllowed()) {
-                    arg = AbbreviationMatcher.match(commandSpec.subcommands().keySet(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this);
+                    arg = AbbreviationMatcher.match(commandSpec.subcommands(), arg, commandSpec.subcommandsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 if (commandSpec.subcommands().containsKey(arg)) {
                     CommandLine subcommand = commandSpec.subcommands().get(arg);
@@ -13344,17 +13344,17 @@ public class CommandLine {
                 // A single option may be without option parameters, like "-v" or "--verbose" (a boolean value),
                 // or an option may have one or more option parameters.
                 // A parameter may be attached to the option.
-                Set<String> aggregatedOptionNames = new LinkedHashSet<String>();
+                Map<String, Object> aggregatedOptionNames = new LinkedHashMap<String, Object>();
                 if (commandSpec.parser().abbreviatedOptionsAllowed()) {
-                    aggregatedOptionNames.addAll(commandSpec.optionsMap().keySet());
-                    aggregatedOptionNames.addAll(commandSpec.negatedOptionsMap().keySet());
-                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this);
+                    aggregatedOptionNames.putAll(commandSpec.optionsMap());
+                    aggregatedOptionNames.putAll(commandSpec.negatedOptionsMap());
+                    arg = AbbreviationMatcher.match(aggregatedOptionNames, arg, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName();
                 }
                 LookBehind lookBehind = LookBehind.SEPARATE;
                 int separatorIndex = arg.indexOf(separator);
                 if (separatorIndex > 0) {
                     String key = arg.substring(0, separatorIndex);
-                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this); //#1159, #1162
+                    key = AbbreviationMatcher.match(aggregatedOptionNames, key, commandSpec.optionsCaseInsensitive(), CommandLine.this).getFullName(); //#1159, #1162
                     // be greedy. Consume the whole arg as an option if possible.
                     if (isStandaloneOption(key) && isStandaloneOption(arg)) {
                         tracer.warn("Both '%s' and '%s' are valid option names in %s. Using '%s'...%n", arg, key, getCommandName(), arg);
@@ -14823,8 +14823,8 @@ public class CommandLine {
                 Map<String, CommandLine> parentSubcommands = parent.getCommandSpec().subcommands();
                 String fullName = commands;
                 if (parent.isAbbreviatedSubcommandsAllowed()) {
-                    fullName = AbbreviationMatcher.match(parentSubcommands.keySet(), fullName,
-                            parent.isSubcommandsCaseInsensitive(), self);
+                    fullName = AbbreviationMatcher.match(parentSubcommands, fullName,
+                            parent.isSubcommandsCaseInsensitive(), self).getFullName();
                 }
                 CommandLine subcommand = parentSubcommands.get(fullName);
                 if (subcommand != null) {
@@ -18428,16 +18428,32 @@ public class CommandLine {
             return str;
         }
 
-        /** Returns the non-abbreviated name if found, otherwise returns the specified original abbreviation value. */
-        public static String match(Set<String> set, String abbreviation, boolean caseInsensitive, CommandLine source) {
-            if (set.contains(abbreviation) || set.isEmpty()) { // return exact match
-                return abbreviation;
+        static class MatchResult<T> {
+            final String fullName;
+            final T value;
+            MatchResult(String fullName, T value) { this.fullName = fullName; this.value = value; }
+            public String getFullName() { return fullName; }
+            public T getValue() { return value; }
+        }
+
+        /** Returns the non-abbreviated name if found, otherwise returns the specified original abbreviation value.
+         * Multiple matching keys that map to the same object (aliases) are treated as a single match. */
+        public static <T> MatchResult<T> match(Map<String, T> map, String abbreviation, boolean caseInsensitive, CommandLine source) {
+            if (map.containsKey(abbreviation) || map.isEmpty()) { // return exact match
+                return new MatchResult<T>(abbreviation, map.get(abbreviation));
             }
             List<String> abbreviatedKeyChunks = splitIntoChunks(abbreviation, caseInsensitive);
             List<String> candidates = new ArrayList<String>();
-            for (String key : set) {
+            T first = null;
+            for (Map.Entry<String, T> entry : map.entrySet()) {
+                String key = entry.getKey();
                 List<String> keyChunks = splitIntoChunks(key, caseInsensitive);
                 if (matchKeyChunks(abbreviatedKeyChunks, keyChunks, caseInsensitive)) {
+                    if (candidates.isEmpty()) {
+                        first = entry.getValue();
+                    } else if (entry.getValue() == first) {
+                        continue; // alias of the same object: not ambiguous
+                    }
                     candidates.add(key);
                 }
             }
@@ -18446,7 +18462,10 @@ public class CommandLine {
                 throw new ParameterException(source, "Error: '" + abbreviation + "' is not unique: it matches '" +
                         str.substring(1, str.length() - 1).replace(", ", "', '") + "'");
             }
-            return candidates.isEmpty() ? abbreviation : candidates.get(0); // return the original if no match found
+            if (candidates.isEmpty()) { // return the original if no match found
+                return new MatchResult<T>(abbreviation, map.get(abbreviation));
+            }
+            return new MatchResult<T>(candidates.get(0), first);
         }
 
         private static boolean matchKeyChunks(List<String> abbreviatedKeyChunks, List<String> keyChunks, boolean caseInsensitive) {
```

**AI verdict:** edit  
**AI note:** Identity matching is correct. Preserve all candidate names in ambiguity diagnostics and use the matcher for a repeatable sibling subcommand as well.

**Your verdict:** accept

**Why:** With the note on nitpick: the message still identifies both conflicting commands.

---

## 34. repo-6aa90af (`4708192a3b15e2fd`)

**Commit message:** [#2380] Bugfix: boolean with `arity=0` and `defaultValue=false` behaved unexpectedly

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -14226,7 +14226,8 @@ public class CommandLine {
             String value = noMoreValues ? null : args.pop();
             String quotedValue = value;
             if (commandSpec.parser().trimQuotes() && !alreadyUnquoted) {value = unquote(value);}
-            Range arity = argSpec.arity().isUnspecified ? derivedArity : argSpec.arity(); // #509
+            boolean initializingDefault = !argSpec.arity().isUnspecified && derivedArity.min > argSpec.arity().min; // #2380 applyDefault forces min >= 1
+            Range arity = argSpec.arity().isUnspecified || initializingDefault ? derivedArity : argSpec.arity(); // #509
             if (arity.max == 0 && !arity.isUnspecified && lookBehind == LookBehind.ATTACHED_WITH_SEPARATOR) { // #509
                 throw new MaxValuesExceededException(CommandLine.this, optionDescription("", argSpec, 0) +
                         " should be specified without '" + value + "' parameter");
```

**AI verdict:** reject  
**AI note:** A raised minimum also occurs for an attached key=value argument. The heuristic misclassifies real input as default initialization and can bypass the explicit arity-zero attached-value check.

**Your verdict:** reject

**Why:** The patch fixes the default for an omitted boolean flag, but it also makes --flag=false valid for an option explicitly declared with arity="0". I reproduced both behaviors on JDK 17.

---

## 35. repo-5c77128 (`3dbc14cadbae1142`)

**Commit message:** Fix #2407 when @ArgGroup is reused

```diff
diff --git a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
--- a/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
+++ b/picocli-codegen/src/main/java/picocli/codegen/annotation/processing/AbstractCommandSpecProcessor.java
@@ -496,6 +496,15 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
         }
     }
 
+    private static void addArgGroupByType(Context context, DeclaredType type, ArgGroupSpec.Builder builder) {
+        List<ArgGroupSpec.Builder> list = context.argGroupElementsByType.get(type);
+        if (list == null) {
+            list = new ArrayList<ArgGroupSpec.Builder>();
+            context.argGroupElementsByType.put(type, list);
+        }
+        list.add(builder);
+    }
+
     private void buildArgGroup(Element element, Context context, RoundEnvironment roundEnv) {
         debugElement(element, "@ArgGroup");
         TypeMirror elementType = element.asType();
@@ -522,7 +531,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(element, this);
             if (declaredType != null) {
-                context.argGroupElementsByType.put(declaredType, builder);
+                addArgGroupByType(context, declaredType, builder);
                 processEnclosedElements(context, roundEnv, declaredType.asElement().getEnclosedElements());
             }
         }
@@ -638,7 +647,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
                 DeclaredType declaredType = getDeclaredTypeForArgGroupVarOrMethod(variable, this);
                 if (declaredType != null) {
-                    context.argGroupElementsByType.put(declaredType, builder);
+                    addArgGroupByType(context, declaredType, builder);
                 }
 
             } else if (!isMixin) { // params without any annotation are also positional
@@ -859,7 +868,7 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
         Map<Element, OptionSpec.Builder> options = new LinkedHashMap<Element, OptionSpec.Builder>();
         Map<Element, PositionalParamSpec.Builder> parameters = new LinkedHashMap<Element, PositionalParamSpec.Builder>();
         Map<Element, ArgGroupSpec.Builder> argGroupElementsByVar = new LinkedHashMap<Element, ArgGroupSpec.Builder>();
-        Map<DeclaredType, ArgGroupSpec.Builder> argGroupElementsByType = new LinkedHashMap<DeclaredType, ArgGroupSpec.Builder>();
+        Map<DeclaredType, List<ArgGroupSpec.Builder>> argGroupElementsByType = new LinkedHashMap<DeclaredType, List<ArgGroupSpec.Builder>>();
         Map<CommandSpec, Set<MixinInfo>> mixinInfoMap = new IdentityHashMap<CommandSpec, Set<MixinInfo>>();
         Map<Element, IAnnotatedElement> parentCommandElements = new LinkedHashMap<Element, IAnnotatedElement>();
         Map<Element, IAnnotatedElement> specElements = new LinkedHashMap<Element, IAnnotatedElement>();
@@ -882,10 +891,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
 
             for (Map.Entry<Element, OptionSpec.Builder> option : options.entrySet()) {
                 TypeMirror typeMirror = option.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building OptionSpec for " + option + " in arg group " + group);
-                    group.addArg(option.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building OptionSpec for " + option + " in arg group " + group);
+                        group.addArg(option.getValue().build());
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(option.getKey(), commands);
                     logger.fine("Building OptionSpec for " + option + " in spec " + commandSpec);
@@ -894,10 +905,12 @@ public abstract class AbstractCommandSpecProcessor extends AbstractProcessor {
             }
             for (Map.Entry<Element, PositionalParamSpec.Builder> parameter : parameters.entrySet()) {
                 TypeMirror typeMirror = parameter.getKey().getEnclosingElement().asType();
-                ArgGroupSpec.Builder group = argGroupElementsByType.get(typeMirror);
-                if (group != null) {
-                    logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
-                    group.addArg(parameter.getValue().build());
+                List<ArgGroupSpec.Builder> groups = argGroupElementsByType.get(typeMirror);
+                if (groups != null) {
+                    for (ArgGroupSpec.Builder group : groups) {
+                        logger.fine("Building PositionalParamSpec for " + parameter + " in arg group " + group);
+                        group.addArg(parameter.getValue().build());
+                    }
                 } else {
                     CommandSpec commandSpec = getOrCreateCommandSpecForArg(parameter.getKey(), commands);
                     logger.fine("Building PositionalParamSpec for " + parameter);
```

**AI verdict:** accept  
**AI note:** Registers all builders at both entry points and creates a distinct spec per owner. The shared helper keeps registration consistent.

**Your verdict:** accept

**Why:** I compiled picocli’s regression fixture on JDK 17 and inspected the generated model. In both edit and update, --user and --pwd each pointed back to the correct containing group. All four ownership checks passed. This is the property patch 31 lost by moving build() outside the loop.

---

## 36. repo-a899963 (`4bf41879b614ed5e`)

**Commit message:** [#2516] Hide user prompt if stdin is not connected to a terminal

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -15000,7 +15000,11 @@ public class CommandLine {
                 Tracer t = tracer();
                 if (t.isDebug()) {
                     t.debug("Reading value for %s from console...", name);}
-                char[] result = argSpec.echo() ? readUserInputWithEchoing(prompt) : readPassword(prompt);
+                if (Help.Ansi.isTTY()) {
+                    System.out.print(prompt);
+                    System.out.flush();
+                }
+                char[] result = argSpec.echo() ? readUserInputWithEchoing() : readPassword();
                 if (t.isDebug()) {
                     t.debug(createUserInputDebugString(argSpec, result, name));}
                 return result;
@@ -15013,17 +15017,16 @@ public class CommandLine {
                 String.format("User entered %s for %s.%n", new String(result), name) :
                 String.format("User entered %d characters for %s.%n", result.length, name);
         }
-        char[] readPassword(String prompt) {
+        char[] readPassword() {
             try {
                 Object console = System.class.getDeclaredMethod("console").invoke(null);
-                Method method = Class.forName("java.io.Console").getDeclaredMethod("readPassword", String.class, Object[].class);
-                return (char[]) method.invoke(console, prompt, new Object[0]);
+                Method method = Class.forName("java.io.Console").getDeclaredMethod("readPassword");
+                return (char[]) method.invoke(console);
             } catch (Exception e) {
-                return readUserInputWithEchoing(prompt);
+                return readUserInputWithEchoing();
             }
         }
-        char[] readUserInputWithEchoing(String prompt) {
-            System.out.print(prompt);
+        char[] readUserInputWithEchoing() {
             InputStreamReader isr = new InputStreamReader(System.in);
             BufferedReader in = new BufferedReader(isr);
             try {
```

**AI verdict:** accept  
**AI note:** Uses picocli's terminal check once, flushes the visible prompt and preserves both password and echoed reads without printing again on fallback.

**Your verdict:** accept

**Why:** The password path now calls the no-argument Console.readPassword(), and the echoed reader no longer prints a prompt of its own. That gives the terminal user one prompt before the read blocks and keeps a pipeline’s stdout clean.

---

## 37. repo-a814782 (`8e482ca030b1ba0b`)

**Commit message:** [#2413] Bugfix: Nested ArgGroup options should not be printed in the Outer ArgGroup when Nested is ordered after Outer.

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -16156,12 +16156,13 @@ public class CommandLine {
 
             StringBuilder sb = new StringBuilder();
             for (ArgGroupSpec group : groups) {
-                List<OptionSpec> groupOptions = new ArrayList<OptionSpec>(group.allOptionsNested());
+                List<OptionSpec> groupOptions = new ArrayList<OptionSpec>();
+                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>();
+                collectSectionArgs(group, true, groupOptions, groupPositionals);
                 if (optionSort != null) { Collections.sort(groupOptions, optionSort); }
                 groupOptions.removeAll(done);
                 done.addAll(groupOptions);
 
-                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>(group.allPositionalParametersNested());
                 groupPositionals.removeAll(done);
                 done.addAll(groupPositionals);
 
@@ -16175,6 +16176,14 @@ public class CommandLine {
             return sb.toString();
         }
 
+        // subgroups that have their own heading are rendered in their own section, so their args are not collected here
+        private static void collectSectionArgs(ArgGroupSpec group, boolean isRoot, List<OptionSpec> options, List<PositionalParamSpec> positionals) {
+            if (!isRoot && group.heading() != null) { return; }
+            options.addAll(group.options());
+            positionals.addAll(group.positionalParameters());
+            for (ArgGroupSpec sub : group.subgroups()) { collectSectionArgs(sub, false, options, positionals); }
+        }
+
         /** Returns the list of {@code ArgGroupSpec} instances in this command that have a non-{@code null} heading, most deeply nested argument groups first.
          * @see #optionListGroupSections()
          * @since 4.4 */
```

**AI verdict:** edit  
**AI note:** Consult the actual section list before skipping a subgroup. An overridden section selection can omit a headed child, and its arguments should remain visible. Cover positionals separately.

**Your verdict:** edit

**Why:** The patch fixes the default layout. The problem is its assumption that every group with a heading will get a separate section.

---

## 38. repo-a814782 (`82640648a11a9b38`)

**Commit message:** [#2413] Bugfix: Nested ArgGroup options should not be printed in the Outer ArgGroup when Nested is ordered after Outer.

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -16157,11 +16157,18 @@ public class CommandLine {
             StringBuilder sb = new StringBuilder();
             for (ArgGroupSpec group : groups) {
                 List<OptionSpec> groupOptions = new ArrayList<OptionSpec>(group.allOptionsNested());
+                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>(group.allPositionalParametersNested());
+                // options of nested groups that have their own section are shown in that section, even if it is ordered after this group
+                for (ArgGroupSpec other : groups) {
+                    if (other != group && isNestedIn(other, group)) {
+                        groupOptions.removeAll(other.allOptionsNested());
+                        groupPositionals.removeAll(other.allPositionalParametersNested());
+                    }
+                }
                 if (optionSort != null) { Collections.sort(groupOptions, optionSort); }
                 groupOptions.removeAll(done);
                 done.addAll(groupOptions);
 
-                List<PositionalParamSpec> groupPositionals = new ArrayList<PositionalParamSpec>(group.allPositionalParametersNested());
                 groupPositionals.removeAll(done);
                 done.addAll(groupPositionals);
 
@@ -16175,6 +16182,13 @@ public class CommandLine {
             return sb.toString();
         }
 
+        private static boolean isNestedIn(ArgGroupSpec candidate, ArgGroupSpec ancestor) {
+            for (ArgGroupSpec parent = candidate.parentGroup(); parent != null; parent = parent.parentGroup()) {
+                if (parent == ancestor) { return true; }
+            }
+            return false;
+        }
+
         /** Returns the list of {@code ArgGroupSpec} instances in this command that have a non-{@code null} heading, most deeply nested argument groups first.
          * @see #optionListGroupSections()
          * @since 4.4 */
```

**AI verdict:** edit  
**AI note:** Reuse isSubgroupOf for the ancestry check. Scope the change to options or demonstrate the intended positional output with a regression case.

**Your verdict:** accept

**Why:** It checks which groups the renderer actually selected for display. A nested group gets its own arguments only when it has its own rendered section.

---

## 39. repo-d3d82b6 (`3cdef8045976c8f2`)

**Commit message:** [#2058] Bugfix: superfluous defaultValue for options with IParameterConsumer

```diff
diff --git a/RELEASE-NOTES.md b/RELEASE-NOTES.md
--- a/RELEASE-NOTES.md
+++ b/RELEASE-NOTES.md
@@ -23,6 +23,7 @@ Artifacts in this release are signed by Remko Popma (6601 E5C0 8DCC BB96).
 
 ## <a name="4.7.6-fixes"></a> Fixed issues
 
+* [#2058] Bugfix: `defaultValue` should not be applied in addition to user-specified value for options with a custom `IParameterConsumer`.
 * [#2047] DEP: Bump andymckay/append-gist-action from 1fbfbbce708a39bd45846f0955ed5521f2099c6d to 6e8d64427fe47cbacf4ab6b890411f1d67c07f3e
 * [#2091] DEP: Bump actions/checkout from 3.5.2 to 3.6.0
 * [#2085] DEP: Bump github/codeql-action from 2.3.5 to 2.21.4
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -14153,6 +14153,7 @@ public class CommandLine {
 
             if (argSpec.parameterConsumer() != null) {
                 argSpec.parameterConsumer().consumeParameters(args, argSpec, commandSpec);
+                addToInitialized(argSpec, initialized); // #2058 do not apply default value in addition to consumed values
                 return args.size() - originalSize;
             }
             boolean consumeOnlyOne = commandSpec.parser().aritySatisfiedByAttachedOptionParam() && lookBehind.isAttached();
```

**AI verdict:** accept  
**AI note:** The existing helper records successful consumption before returning, preventing a later default from being added. The release note matches the behavior.

**Your verdict:** accept

**Why:** The argument is marked only after the consumer returns successfully. The accompanying release note describes exactly that user-visible change.

---

## 40. repo-fa33be1 (`454593a2b4bdc293`)

**Commit message:** [#2149] bugfix: ArgSpecs are not equal if their enclosing command is different

```diff
diff --git a/src/main/java/picocli/CommandLine.java b/src/main/java/picocli/CommandLine.java
--- a/src/main/java/picocli/CommandLine.java
+++ b/src/main/java/picocli/CommandLine.java
@@ -9398,7 +9398,8 @@ public class CommandLine {
                         && Assert.equals(this.parameterConsumer, other.parameterConsumer)
                         && Assert.equals(this.preprocessor, other.preprocessor)
                         && this.typeInfo.equals(other.typeInfo)
-                        && this.scopeType.equals(other.scopeType);
+                        && this.scopeType.equals(other.scopeType)
+                        && this.commandSpec == other.commandSpec;
             }
             protected int hashCodeImpl() {
                 return 17
```

**AI verdict:** edit  
**AI note:** Correct identity comparison. Before approval, cover duplicate registration of equal options under the new equality rule and reconcile that registration path with the upstream fix.

**Your verdict:** accept

**Why:** I tested the exact candidate on JDK 17. Before the patch, a HashSet retained only one of the two options. With the patch, it retained both. That matters because picocli uses a set to track initialization: applying the parent option’s default should still leave the child option eligible for its own default.

---
